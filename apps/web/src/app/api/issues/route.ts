import { issueCategories } from "@/lib/campus-issues";
import { canModerate, canReviewSensitiveIssues, getSpillSession, isLiveMode, isSpillRequestOrigin } from "@/server/auth";
import { getDatabase, inTransaction } from "@/server/db";
import { buildCampusIssueReport, issuePeriodStart } from "@/server/issue-reports";
import { enforceHourlyLimit } from "@/server/rate-limit";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_BODY_BYTES = 10_000;
const noCache = { headers: { "Cache-Control": "no-store" } };

function error(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

export async function GET(request: Request) {
  if (!isLiveMode()) return error(404, "NOT_FOUND", "Campus issues are available in shared mode.");
  try {
    const session = await getSpillSession(request.headers);
    if (!session) return error(401, "SIGN_IN_REQUIRED", "Log in to continue.");
    const params = new URL(request.url).searchParams;
    const communityReportPeriod = params.get("communityReport");
    if (communityReportPeriod !== null) {
      if (communityReportPeriod !== "week" && communityReportPeriod !== "month") {
        return error(400, "INVALID_INPUT", "Choose a time period.");
      }
      return Response.json(await buildCampusIssueReport(communityReportPeriod, false), noCache);
    }
    const moderatorDesk = params.get("desk") === "1";
    const period = params.get("summary");
    const reportPeriod = params.get("report");
    if ((moderatorDesk || period || reportPeriod !== null) && !canModerate(session.user)) {
      return error(403, "FORBIDDEN", "This account cannot review campus issues.");
    }
    const sensitiveAccess = canReviewSensitiveIssues(session.user);
    if (reportPeriod !== null) {
      if (reportPeriod !== "week" && reportPeriod !== "month") {
        return error(400, "INVALID_INPUT", "Choose a time period.");
      }
      return Response.json(await buildCampusIssueReport(reportPeriod, sensitiveAccess), noCache);
    }
    const db = getDatabase();
    if (period) {
      if (period !== "week" && period !== "month") {
        return error(400, "INVALID_INPUT", "Choose a time period.");
      }
      const { rows } = await db.query(`SELECT category, count(*)::int AS total,
        count(CASE WHEN status = 'resolved' THEN 1 END)::int AS resolved FROM spill_campus_issue
        WHERE created_at >= $1 AND ($2 OR NOT "sensitive") GROUP BY category ORDER BY category`, [issuePeriodStart(period), sensitiveAccess]);
      return Response.json(rows, noCache);
    }
    const before = params.get("before");
    const updates = db.engine === "mariadb"
      ? `JSON_ARRAYAGG(JSON_OBJECT('status', u.status, 'note', u.note, 'created_at',
          DATE_FORMAT(u.created_at, '%Y-%m-%dT%H:%i:%s.%fZ')) ORDER BY u.id ASC)`
      : `json_agg(json_build_object('status', u.status, 'note', u.note, 'created_at', u.created_at) ORDER BY u.id ASC)`;
    const { rows } = await db.query<{ id: string }>(`SELECT i.id, i.title, i.details, i.category, i."sensitive", i.status, i.updated_at,
      (SELECT u.note FROM spill_campus_issue_update u WHERE u.issue_id = i.id ORDER BY u.id DESC LIMIT 1) AS latest_note,
      coalesce(
        (SELECT ${updates} FROM spill_campus_issue_update u WHERE u.issue_id = i.id),
        '[]'::json
      ) AS updates
      FROM spill_campus_issue i WHERE (($2::boolean AND ($4 OR NOT i."sensitive")) OR (NOT $2 AND i.reporter_id = $1))
      AND ($3::uuid IS NULL OR (i.updated_at, i.id) < (SELECT updated_at, id FROM spill_campus_issue WHERE id = $3
        AND (($2 AND ($4 OR NOT "sensitive")) OR (NOT $2 AND reporter_id = $1))))
      ORDER BY i.updated_at DESC, i.id DESC LIMIT 26`, [session.user.id, moderatorDesk, before && uuid.test(before) ? before : null, sensitiveAccess]);
    return Response.json({ items: rows.slice(0, 25), nextCursor: rows.length > 25 ? rows[24].id : null }, noCache);
  } catch {
    return error(503, "UNAVAILABLE", "Campus issues are temporarily unavailable.");
  }
}

export async function POST(request: Request) {
  if (!isLiveMode()) return error(404, "NOT_FOUND", "Campus issues are available in shared mode.");
  if (!isSpillRequestOrigin(request)) return error(403, "FORBIDDEN", "This request must come from Spill.");
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return error(415, "INVALID_INPUT", "Send a JSON request.");
  }

  let body: Record<string, unknown>;
  try {
    if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
      return error(413, "TOO_LARGE", "This request is too large.");
    }
    const content = await request.text();
    if (Buffer.byteLength(content) > MAX_BODY_BYTES) {
      return error(413, "TOO_LARGE", "This request is too large.");
    }
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid request");
    body = parsed as Record<string, unknown>;
  } catch {
    return error(400, "INVALID_INPUT", "Check the information you entered.");
  }

  try {
    const session = await getSpillSession(request.headers);
    if (!session) return error(401, "SIGN_IN_REQUIRED", "Log in to continue.");
    const db = getDatabase();
    if (body.action === "submit") {
      if (!(await enforceHourlyLimit(session.user.id, "submitIssue", 10))) {
        return error(429, "RATE_LIMITED", "You’ve reached the hourly submission limit.");
      }
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const details = typeof body.details === "string" ? body.details.trim() : "";
      if (!title || title.length > 120 || !details || details.length > 2000 || typeof body.sensitive !== "boolean"
        || !issueCategories.some((category) => category === body.category)) {
        return error(400, "INVALID_INPUT", "Complete the title, category, and details.");
      }
      await db.query(
        `INSERT INTO spill_campus_issue (reporter_id, category, title, details, "sensitive")
         VALUES ($1, $2, $3, $4, $5)`,
        [session.user.id, body.category, title, details, body.sensitive],
      );
      return new Response(null, { status: 204 });
    }
    if (body.action !== "review") return error(400, "INVALID_INPUT", "Choose a supported action.");
    if (!canModerate(session.user)) return error(403, "FORBIDDEN", "This account cannot review campus issues.");
    if (!(await enforceHourlyLimit(session.user.id, "reviewIssue", 120))) {
      return error(429, "RATE_LIMITED", "You’ve reached the hourly limit for this action. Try later.");
    }
    const { id, status, expected } = body;
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (typeof id !== "string" || !uuid.test(id) || (status !== "in_review" && status !== "resolved" && status !== "closed")
      || (expected !== "submitted" && expected !== "in_review" && expected !== "resolved" && expected !== "closed")
      || expected === status || note.length > 500) {
      return error(400, "INVALID_INPUT", "Choose a different status and enter a note of up to 500 characters.");
    }
    const rowCount = await inTransaction(async (client) => {
      const updated = await client.query(`UPDATE spill_campus_issue SET status = $2, updated_at = now()
        WHERE id = $1 AND status = $3 AND ($4 OR NOT "sensitive")`,
      [id, status, expected, canReviewSensitiveIssues(session.user)]);
      if (updated.rowCount) {
        await client.query(`INSERT INTO spill_campus_issue_update (issue_id, moderator_id, status, note)
          VALUES ($1, $2, $3, $4)`, [id, session.user.id, status, note]);
      }
      return updated.rowCount;
    });
    return rowCount ? new Response(null, { status: 204 }) : error(409, "CONFLICT", "This issue changed. Refresh the list and try again.");
  } catch {
    return error(503, "UNAVAILABLE", "The change could not be saved. Try again shortly.");
  }
}
