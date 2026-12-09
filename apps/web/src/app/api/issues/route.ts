import { issueCategories } from "@/lib/campus-issues";
import { canModerate, canReviewSensitiveIssues, getSpillSession, isLiveMode, isSpillRequestOrigin } from "@/server/auth";
import { getDatabase } from "@/server/db";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const noCache = { headers: { "Cache-Control": "no-store" } };

function error(status: number, message: string) {
  return Response.json({ error: { message } }, { status });
}

export async function GET(request: Request) {
  if (!isLiveMode()) return error(404, "Campus issues are available in shared mode.");
  try {
    const session = await getSpillSession(request.headers);
    if (!session) return error(401, "Log in to continue.");
    const params = new URL(request.url).searchParams;
    const moderatorDesk = params.get("desk") === "1";
    const period = params.get("summary");
    if ((moderatorDesk || period) && !canModerate(session.user)) return error(403, "This account cannot review campus issues.");
    const db = getDatabase();
    const sensitiveAccess = canReviewSensitiveIssues(session.user);
    if (period) {
      if (period !== "week" && period !== "month") return error(400, "Choose a time period.");
      const { rows } = await db.query(`SELECT category, count(*)::int AS total,
        count(*) FILTER (WHERE status = 'resolved')::int AS resolved FROM spill_campus_issue
        WHERE created_at >= date_trunc($1, now()) AND ($2 OR NOT sensitive) GROUP BY category ORDER BY category`, [period, sensitiveAccess]);
      return Response.json(rows, noCache);
    }
    const before = params.get("before");
    const { rows } = await db.query(`SELECT i.id, i.title, i.details, i.category, i.sensitive, i.status, i.updated_at,
      (SELECT u.note FROM spill_campus_issue_update u WHERE u.issue_id = i.id ORDER BY u.id DESC LIMIT 1) AS latest_note
      FROM spill_campus_issue i WHERE (($2::boolean AND ($4 OR NOT i.sensitive)) OR (NOT $2 AND i.reporter_id = $1))
      AND ($3::uuid IS NULL OR (i.updated_at, i.id) < (SELECT updated_at, id FROM spill_campus_issue WHERE id = $3
        AND (($2 AND ($4 OR NOT sensitive)) OR (NOT $2 AND reporter_id = $1))))
      ORDER BY i.updated_at DESC, i.id DESC LIMIT 26`, [session.user.id, moderatorDesk, before && uuid.test(before) ? before : null, sensitiveAccess]);
    return Response.json({ items: rows.slice(0, 25), nextCursor: rows.length > 25 ? rows[24].id : null }, noCache);
  } catch { return error(503, "Campus issues are temporarily unavailable."); }
}

export async function POST(request: Request) {
  if (!isLiveMode()) return error(404, "Campus issues are available in shared mode.");
  if (!isSpillRequestOrigin(request)) return error(403, "This request must come from Spill.");
  let body: Record<string, unknown>;
  try {
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return error(415, "Send a JSON request.");
    const content = await request.text();
    if (Buffer.byteLength(content) > 10_000) return error(413, "This request is too large.");
    body = JSON.parse(content);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request");
  } catch { return error(400, "Check the information you entered."); }

  try {
    const session = await getSpillSession(request.headers);
    if (!session) return error(401, "Log in to continue.");
    const db = getDatabase();
    if (body.action === "submit") {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const details = typeof body.details === "string" ? body.details.trim() : "";
      if (!title || title.length > 120 || !details || details.length > 2000 || typeof body.sensitive !== "boolean"
        || !issueCategories.some((category) => category === body.category)) return error(400, "Complete the title, category, and details.");
      const { rowCount } = await db.query(`INSERT INTO spill_campus_issue (reporter_id, category, title, details, sensitive)
        SELECT $1, $2, $3, $4, $5 WHERE (SELECT count(*) FROM spill_campus_issue WHERE reporter_id = $1 AND created_at >= now() - interval '1 hour') < 10`,
      [session.user.id, body.category, title, details, body.sensitive]);
      return rowCount ? new Response(null, { status: 204 }) : error(429, "You’ve reached the hourly submission limit.");
    }
    if (body.action !== "review") return error(400, "Choose a supported action.");
    if (!canModerate(session.user)) return error(403, "This account cannot review campus issues.");
    const { id, status, expected } = body;
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (typeof id !== "string" || !uuid.test(id) || (status !== "in_review" && status !== "resolved" && status !== "closed")
      || (expected !== "submitted" && expected !== "in_review" && expected !== "resolved" && expected !== "closed")
      || expected === status || note.length > 500) return error(400, "Choose a different status and enter a note of up to 500 characters.");
    const { rowCount } = await db.query(`WITH changed AS (
      UPDATE spill_campus_issue SET status = $3, updated_at = now() WHERE id = $1 AND status = $5 AND ($6 OR NOT sensitive) RETURNING id
    ) INSERT INTO spill_campus_issue_update (issue_id, moderator_id, status, note) SELECT id, $2, $3, $4 FROM changed`,
    [id, session.user.id, status, note, expected, canReviewSensitiveIssues(session.user)]);
    return rowCount ? new Response(null, { status: 204 }) : error(409, "This issue changed. Refresh the list and try again.");
  } catch { return error(503, "The change could not be saved. Try again shortly."); }
}
