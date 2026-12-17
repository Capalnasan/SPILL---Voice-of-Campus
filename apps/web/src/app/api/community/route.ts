import { randomUUID } from "node:crypto";
import {
  canAccessModerationDesk,
  canApproveReveal,
  canModerate,
  getAuth,
  getSpillSession,
  isLiveMode,
  isSpillRequestOrigin,
  moderatorEmails,
  revealApproverEmails,
} from "@/server/auth";
import { loadCommunity } from "@/server/community";
import { listModeration, reviewReport, type ModerationAction, type ModerationQueueStatus } from "@/server/moderation";
import { getDatabase, inTransaction } from "@/server/db";
import { processPostImage } from "@/server/post-image";
import { reviewPublication } from "@/server/publication-review";
import { enforceHourlyLimit } from "@/server/rate-limit";
import { isPostCategory, type PostCategory } from "@/lib/post-topics";
import { MAX_LIVE_IMAGE_BYTES } from "@/lib/media-limits";
import { isReportReason } from "@/repositories/local-reports-repository";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const requestLimit = Math.ceil(MAX_LIVE_IMAGE_BYTES / 3) * 4 + 10_000;
const moderationActions: readonly string[] = ["remove", "dismiss", "suspend", "restore", "warn"];
const hourlyLimits = new Map<string, number>([
  ["createPost", 20],
  ["editPost", 40],
  ["reply", 80],
  ["report", 20],
  ["reportAccount", 20],
  ["deleteAccount", 5],
  ["deletePost", 40],
  ["deleteReply", 60],
  ["reaction", 180],
  ["replyReaction", 180],
  ["bookmark", 120],
  ["vote", 60],
  ["hidePost", 60],
  ["follow", 60],
  ["accountFilter", 60],
  ["mutedWord", 60],
  ["profile", 30],
  ["anonymousDefault", 60],
  ["notificationPreference", 60],
  ["readActivity", 120],
  ["reviewReport", 120],
]);

function error(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

async function checkPublication(
  draft: Parameters<typeof reviewPublication>[0],
): Promise<{ ok: true; category: PostCategory } | { ok: false; response: Response }> {
  const result = await reviewPublication(draft);
  if (!result) {
    return {
      ok: false,
      response: error(503, "MODERATION_UNAVAILABLE", "The publishing check is temporarily unavailable. Your draft was kept. Try again shortly."),
    };
  }
  if (result.decision === "publish") {
    return { ok: true, category: result.category ?? "community" };
  }
  return {
    ok: false,
    response: Response.json({ error: {
      code: "PUBLICATION_REVIEW", message: result.message,
      decision: result.decision, suggestedRewrite: result.suggested_rewrite,
      urgency: result.urgency, category: result.category,
    } }, { status: 422 }),
  };
}

function validId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

function cleanText(value: unknown, length: number) {
  return typeof value === "string" && value.trim().length <= length ? value.trim() : "";
}

export async function GET(request: Request) {
  if (!isLiveMode()) return error(404, "NOT_FOUND", "Shared data is unavailable in this demo.");
  try {
    const session = await getSpillSession(request.headers);
    if (!session) return error(401, "SIGN_IN_REQUIRED", "Log in to continue.");
    const params = new URL(request.url).searchParams;
    if (params.get("moderation") === "1") {
      if (!canAccessModerationDesk(session.user)) return error(403, "FORBIDDEN", "This account cannot review reports.");
      const rawStatus = params.get("status");
      if (rawStatus === "reveals" && !canApproveReveal(session.user)) {
        return error(403, "FORBIDDEN", "This account cannot review identity reveals.");
      }
      const status: ModerationQueueStatus =
        rawStatus === "reveals" ? "reveals" : rawStatus === "reviewed" ? "reviewed" : "open";
      const before = params.get("before");
      const data = await listModeration(
        status,
        validId(before) ? before : null,
        (params.get("q") ?? "").trim().slice(0, 100),
        {
          id: session.user.id,
          authorized: canApproveReveal(session.user),
          onlyAnonymousSpills: !canModerate(session.user),
          protectedEmails: [...moderatorEmails(), ...revealApproverEmails()],
        },
      );
      return Response.json(data, { headers: { "Cache-Control": "no-store" } });
    }
    const idParam = (key: string) => {
      const value = params.get(key);
      return validId(value) ? value : null;
    };
    const scope = params.get("scope");
    const rawCategory = params.get("category");
    const data = await loadCommunity(session.user, {
      postId: idParam("postId"), profile: params.get("profile") === "1",
      scope: scope === "saved" || scope === "following" ? scope : "all",
      category: isPostCategory(rawCategory) ? rawCategory : null,
      search: (params.get("q") ?? "").trim().slice(0, 100), postBefore: idParam("postBefore"),
      replyAfter: idParam("replyAfter"), activityBefore: idParam("activityBefore"),
    });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return error(503, "UNAVAILABLE", "Spill data is temporarily unavailable.");
  }
}

export async function POST(request: Request) {
  if (!isLiveMode()) return error(404, "NOT_FOUND", "Shared data is unavailable in this demo.");
  if (!isSpillRequestOrigin(request)) {
    return error(403, "FORBIDDEN", "This request must come from Spill.");
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return error(415, "INVALID_INPUT", "Send a JSON request.");
  }
  let body: Record<string, unknown>;
  try {
    if (Number(request.headers.get("content-length")) > requestLimit) return error(413, "TOO_LARGE", "This request is too large.");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > requestLimit) return error(413, "TOO_LARGE", "This request is too large.");
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body");
    body = value as Record<string, unknown>;
  } catch {
    return error(400, "INVALID_INPUT", "Check the information you entered.");
  }

  try {
    const session = await getSpillSession(request.headers);
    if (!session) return error(401, "SIGN_IN_REQUIRED", "Log in to continue.");
    const db = getDatabase();
    const viewer = session.user.id;
    const invalid = () => error(400, "INVALID_INPUT", "Check the information you entered.");
    const missing = () => error(404, "NOT_FOUND", "This item is unavailable.");
    const { action, postId } = body;

    if (typeof action === "string") {
      const limit = hourlyLimits.get(action);
      if (limit && !(await enforceHourlyLimit(viewer, action, limit))) {
        return error(429, "RATE_LIMITED", "You’ve reached the hourly limit for this action. Try later.");
      }
    }

    if (action === "createPost") {
      const content = cleanText(body.content, 500);
      const note = cleanText(body.contentNote, 100);
      const options = Array.isArray(body.pollOptions) ? body.pollOptions.map((option) => cleanText(option, 80)) : null;
      if (!content || typeof body.anonymous !== "boolean" || (body.contentNote && !note)
        || (options && (options.length < 2 || options.length > 4 || options.some((option) => !option)
          || new Set(options.map((option) => option.toLowerCase())).size !== options.length))) return invalid();
      const image = body.image === undefined ? null : await processPostImage(body.image);
      if (body.image !== undefined && !image) return error(400, "INVALID_IMAGE", "Choose a still JPG, PNG, or WebP up to 512 KB and 10 megapixels.");
      const review = await checkPublication({ surface: "public_post", content, contentNote: note, pollOptions: options, image });
      if (!review.ok) return review.response;
      await inTransaction(async (client) => {
        const id = randomUUID();
        await client.query(`INSERT INTO spill_post (id, author_id, content, anonymous, content_note, poll_options, category)
          VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, viewer, content, body.anonymous, note || null, options, review.category]);
        if (image) await client.query("INSERT INTO spill_post_image (post_id, bytes) VALUES ($1, $2)", [id, image]);
      });
      return new Response(null, { status: 204 });
    }

    if (action === "reviewReport") {
      if (!canModerate(session.user)) return error(403, "FORBIDDEN", "This account cannot review reports.");
      const { reportId, decision } = body;
      if (!validId(reportId) || typeof decision !== "string" || !moderationActions.includes(decision)) return invalid();
      if (body.note !== undefined && typeof body.note !== "string") return invalid();
      const note = typeof body.note === "string" ? body.note.trim() : "";
      if (decision === "warn") {
        if (note.length < 5 || note.length > 300) {
          return error(400, "INVALID_INPUT", "Enter a warning note between 5 and 300 characters.");
        }
      } else if (note.length > 300) {
        return invalid();
      }
      if (body.restoreTarget !== undefined && body.restoreTarget !== "content" && body.restoreTarget !== "account") {
        return invalid();
      }
      const restoreTarget = decision === "restore" ? body.restoreTarget : undefined;
      const applied = await reviewReport(
        reportId,
        viewer,
        decision as ModerationAction,
        [...moderatorEmails(), ...revealApproverEmails()],
        note,
        restoreTarget,
      );
      return applied ? new Response(null, { status: 204 }) : error(409, "REVIEW_UNAVAILABLE", "This decision is no longer available for the report.");
    }

    if (action === "deleteAccount") {
      if (typeof body.password !== "string" || body.password.length > 128) return invalid();
      try {
        const proof = await getAuth().api.verifyPassword({ headers: request.headers, body: { password: body.password } });
        if (!proof.status) return error(403, "WRONG_PASSWORD", "Enter your current password.");
      } catch { return error(403, "WRONG_PASSWORD", "Enter your current password."); }
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const { rows: [userRow] } = await client.query<{ id: string; name: string; email: string }>(
          `SELECT id, name, email FROM "user" WHERE id = $1 FOR UPDATE`,
          [viewer],
        );
        if (!userRow) {
          await client.query("ROLLBACK");
          return error(401, "SIGN_IN_REQUIRED", "Log in to continue.");
        }

        const { rows: heldPostRows } = await client.query<{ id: string }>(
          `SELECT p.id
           FROM spill_post p
           WHERE p.author_id = $1
             AND (
               EXISTS (SELECT 1 FROM spill_report r WHERE r.post_id = p.id AND r.reply_id IS NULL AND r.status = 'open')
               OR EXISTS (SELECT 1 FROM spill_identity_reveal_request req WHERE req.post_id = p.id AND req.status IN ('pending', 'approved'))
             )`,
          [viewer],
        );
        const heldPostIds = heldPostRows.map((row) => row.id);

        const { rows: heldReplyRows } = await client.query<{ id: string }>(
          `SELECT rep.id
           FROM spill_reply rep
           WHERE rep.author_id = $1
             AND EXISTS (SELECT 1 FROM spill_report r WHERE r.reply_id = rep.id AND r.status = 'open')`,
          [viewer],
        );
        const heldReplyIds = heldReplyRows.map((row) => row.id);

        const { rowCount: openAccountReportCount } = await client.query(
          `SELECT 1 FROM spill_report WHERE status = 'open' AND account_id = $1 LIMIT 1`,
          [viewer],
        );

        if (heldPostIds.length > 0 || heldReplyIds.length > 0 || (openAccountReportCount ?? 0) > 0) {
          await client.query(
            `INSERT INTO spill_sealed_identity (user_id, original_handle, original_email)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id) DO NOTHING`,
            [viewer, userRow.name, userRow.email],
          );
        }

        await client.query(
          `UPDATE spill_post
           SET deleted_at = coalesce(deleted_at, now()),
               removed_by_report = NULL,
               content = CASE WHEN id = ANY($2::uuid[]) THEN content ELSE 'Deleted spill' END,
               content_note = CASE WHEN id = ANY($2::uuid[]) THEN content_note ELSE NULL END,
               poll_options = CASE WHEN id = ANY($2::uuid[]) THEN poll_options ELSE NULL END
           WHERE author_id = $1`,
          [viewer, heldPostIds],
        );

        await client.query(
          `DELETE FROM spill_post_image
           WHERE post_id IN (SELECT id FROM spill_post WHERE author_id = $1)
             AND post_id <> ALL($2::uuid[])`,
          [viewer, heldPostIds],
        );

        await client.query(
          `UPDATE spill_reply
           SET deleted_at = coalesce(deleted_at, now()),
               removed_by_report = NULL,
               content = CASE WHEN id = ANY($2::uuid[]) THEN content ELSE 'Deleted reply' END
           WHERE author_id = $1`,
          [viewer, heldReplyIds],
        );

        await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [viewer]);
        await client.query(`DELETE FROM "account" WHERE "userId" = $1`, [viewer]);
        await client.query(`DELETE FROM spill_preference WHERE user_id = $1`, [viewer]);
        await client.query(`DELETE FROM spill_bookmark WHERE user_id = $1`, [viewer]);
        await client.query(`DELETE FROM spill_follow WHERE follower_id = $1 OR author_id = $1`, [viewer]);
        await client.query(`DELETE FROM spill_account_filter WHERE user_id = $1`, [viewer]);
        await client.query(`DELETE FROM spill_muted_word WHERE user_id = $1`, [viewer]);
        await client.query(`DELETE FROM spill_campus_issue WHERE reporter_id = $1`, [viewer]);
        await client.query(`DELETE FROM spill_notification WHERE user_id = $1 OR actor_id = $1`, [viewer]);
        await client.query(
          `INSERT INTO spill_account_status (user_id, deleted_at) VALUES ($1, now())
           ON CONFLICT (user_id) DO UPDATE SET deleted_at = now(), suspended_by_report = NULL`,
          [viewer],
        );
        await client.query(
          `UPDATE "user"
           SET name = 'deleted-' || id,
               email = 'deleted-' || id || '@spill.invalid',
               "emailVerified" = false,
               image = NULL,
               "updatedAt" = now()
           WHERE id = $1`,
          [viewer],
        );

        await client.query("COMMIT");
        return new Response(null, { status: 204 });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    if (action === "reportAccount") {
      if (typeof body.handle !== "string" || !isReportReason(body.reason)) return invalid();
      const { rowCount } = await db.query(`INSERT INTO spill_report (reporter_id, account_id, reason)
        SELECT $1, u.id, $3 FROM "user" u WHERE u.name = $2 AND u.id <> $1 AND NOT EXISTS (
          SELECT 1 FROM spill_account_status s WHERE s.user_id = u.id AND s.deleted_at IS NOT NULL)
        ON CONFLICT DO NOTHING`, [viewer, body.handle, body.reason]);
      return rowCount ? new Response(null, { status: 204 }) : error(409, "REPORT_UNAVAILABLE", "This account already has an open report from you or is unavailable.");
    }

    if (action === "anonymousDefault") {
      if (typeof body.enabled !== "boolean") return invalid();
      await db.query(`INSERT INTO spill_preference (user_id, anonymous_by_default) VALUES ($1, $2)
        ON CONFLICT (user_id) DO UPDATE SET anonymous_by_default = EXCLUDED.anonymous_by_default`, [viewer, body.enabled]);
      return new Response(null, { status: 204 });
    }

    if (action === "notificationPreference") {
      const { preference, enabled } = body;
      if ((preference !== "reactions" && preference !== "replies") || typeof enabled !== "boolean") return invalid();
      const column = preference === "reactions" ? "reaction_notifications" : "reply_notifications";
      await db.query(`INSERT INTO spill_preference (user_id, ${column}) VALUES ($1, $2)
        ON CONFLICT (user_id) DO UPDATE SET ${column} = EXCLUDED.${column}`, [viewer, enabled]);
      return new Response(null, { status: 204 });
    }

    if (action === "mutedWord") {
      const word = cleanText(body.word, 60).toLowerCase();
      if (!word || typeof body.enabled !== "boolean") return invalid();
      if (body.enabled) {
        await db.query(`INSERT INTO spill_muted_word (user_id, word) SELECT $1, $2
          WHERE (SELECT count(*) FROM spill_muted_word WHERE user_id = $1) < 30 ON CONFLICT DO NOTHING`, [viewer, word]);
      } else {
        await db.query(`DELETE FROM spill_muted_word WHERE user_id = $1 AND word = $2`, [viewer, word]);
      }
      return new Response(null, { status: 204 });
    }

    if (action === "profile") {
      const name = cleanText(body.displayName, 40);
      const bio = typeof body.bio === "string" ? body.bio.trim() : null;
      if (!name || bio === null || bio.length > 160) return invalid();
      await db.query(`INSERT INTO spill_preference (user_id, display_name, bio) VALUES ($1, $2, $3)
        ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, bio = EXCLUDED.bio`, [viewer, name, bio]);
      return new Response(null, { status: 204 });
    }

    if (action === "accountFilter") {
      const kind = body.kind;
      const handle = body.handle;
      if ((kind !== "muted" && kind !== "blocked") || typeof handle !== "string" || !/^[a-z0-9._-]{3,30}$/.test(handle)
        || handle === session.user.name || handle === "anonymous" || typeof body.enabled !== "boolean") return invalid();
      if (body.enabled) {
        await db.query(`INSERT INTO spill_account_filter (user_id, handle, kind) SELECT $1, name, $3 FROM "user"
          WHERE name = $2 ON CONFLICT DO NOTHING`, [viewer, handle, kind]);
      } else {
        await db.query(`DELETE FROM spill_account_filter WHERE user_id = $1 AND handle = $2 AND kind = $3`, [viewer, handle, kind]);
      }
      return new Response(null, { status: 204 });
    }

    if (action === "readActivity") {
      const notice = body.notificationId ?? null;
      if (notice !== null && !validId(notice)) return invalid();
      await db.query(`UPDATE spill_notification SET read_at = now() WHERE user_id = $1
        AND read_at IS NULL AND ($2::uuid IS NULL OR id = $2)`, [viewer, notice]);
      return new Response(null, { status: 204 });
    }

    if (action === "follow") {
      const handle = body.handle;
      if (typeof handle !== "string" || handle === session.user.name || handle === "anonymous" || !/^[a-z0-9._-]{3,30}$/.test(handle)
        || typeof body.enabled !== "boolean") return invalid();
      if (body.enabled) {
        await db.query(`INSERT INTO spill_follow (follower_id, author_id) SELECT $1, id FROM "user"
          WHERE name = $2 ON CONFLICT DO NOTHING`, [viewer, handle]);
      } else {
        await db.query(`DELETE FROM spill_follow WHERE follower_id = $1 AND author_id IN
          (SELECT id FROM "user" WHERE name = $2)`, [viewer, handle]);
      }
      return new Response(null, { status: 204 });
    }

    if (!validId(postId)) return invalid();
    switch (action) {
      case "hidePost": {
        await db.query(`INSERT INTO spill_hidden_post (user_id, post_id) SELECT $1, id FROM spill_post
          WHERE id = $2 AND deleted_at IS NULL ON CONFLICT DO NOTHING`, [viewer, postId]);
        break;
      }
      case "editPost": {
        const content = cleanText(body.content, 500);
        if (!content) return invalid();
        const { rows: [post] } = await db.query<{ content_note: string | null; poll_options: string[] | null; image: Buffer | null }>(`
          SELECT p.content_note, p.poll_options, i.bytes AS image FROM spill_post p
          LEFT JOIN spill_post_image i ON i.post_id = p.id WHERE p.id = $2 AND p.author_id = $1 AND p.deleted_at IS NULL`, [viewer, postId]);
        if (!post) return missing();
        const review = await checkPublication({ surface: "public_post", content, contentNote: post.content_note, pollOptions: post.poll_options, image: post.image });
        if (!review.ok) return review.response;
        const { rowCount } = await db.query(`UPDATE spill_post SET content = $3, category = $4
          WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL`, [viewer, postId, content, review.category]);
        if (!rowCount) return missing();
        break;
      }
      case "deletePost": {
        const { rowCount } = await db.query(`UPDATE spill_post SET deleted_at = now()
          WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL`, [viewer, postId]);
        if (!rowCount) return missing();
        break;
      }
      case "reply": {
        const content = cleanText(body.content, 280);
        const parent = body.parentId ?? null;
        if (!content || (parent !== null && !validId(parent))) return invalid();
        const { rows: [replyContext] } = await db.query<{ post_text: string; parent_text: string | null }>(`
          SELECT p.content AS post_text, r.content AS parent_text FROM spill_post p
          LEFT JOIN spill_reply r ON r.id = $2 AND r.post_id = p.id AND r.deleted_at IS NULL
          WHERE p.id = $1 AND p.deleted_at IS NULL AND ($2::uuid IS NULL OR r.id IS NOT NULL)`, [postId, parent]);
        if (!replyContext) return missing();
        const review = await checkPublication({ surface: "public_reply", content, replyContext });
        if (!review.ok) return review.response;
        const rowCount = await inTransaction(async (client) => {
          const id = randomUUID();
          const inserted = await client.query(`
            INSERT INTO spill_reply (author_id, post_id, content, parent_id, id)
            SELECT $1, p.id, $3, $4, $7 FROM spill_post p WHERE p.id = $2 AND p.deleted_at IS NULL AND p.content = $5
            AND ($4::uuid IS NULL OR EXISTS (
              SELECT 1 FROM spill_reply r WHERE r.id = $4 AND r.post_id = p.id AND r.deleted_at IS NULL AND r.content = $6
            ))`, [viewer, postId, content, parent, replyContext.post_text, replyContext.parent_text, id]);
          if (inserted.rowCount) {
            await client.query(`INSERT INTO spill_notification (user_id, actor_id, post_id, reply_id, kind)
              SELECT p.author_id, $1, p.id, $3, 'reply' FROM spill_post p
              WHERE p.id = $2 AND p.author_id <> $1
                AND NOT EXISTS (SELECT 1 FROM spill_preference f WHERE f.user_id = p.author_id AND NOT f.reply_notifications)
              ON CONFLICT DO NOTHING`, [viewer, postId, id]);
          }
          return inserted.rowCount;
        });
        if (!rowCount) return error(409, "CONVERSATION_CHANGED", "The conversation changed while your reply was being checked. Review the thread and try again.");
        break;
      }
      case "deleteReply": {
        if (!validId(body.replyId)) return invalid();
        const { rowCount } = await db.query(`UPDATE spill_reply SET deleted_at = now()
          WHERE author_id = $1 AND post_id = $2 AND id = $3 AND deleted_at IS NULL`, [viewer, postId, body.replyId]);
        if (!rowCount) return missing();
        break;
      }
      case "reaction": {
        if (typeof body.enabled !== "boolean") return invalid();
        if (body.enabled) {
          await inTransaction(async (client) => {
            const inserted = await client.query(`INSERT INTO spill_post_reaction (user_id, post_id) SELECT $1, id FROM spill_post
              WHERE id = $2 AND deleted_at IS NULL ON CONFLICT DO NOTHING`, [viewer, postId]);
            if (inserted.rowCount) {
              await client.query(`INSERT INTO spill_notification (user_id, actor_id, post_id, kind)
                SELECT p.author_id, $1, p.id, 'like' FROM spill_post p
                WHERE p.id = $2 AND p.author_id <> $1
                  AND NOT EXISTS (SELECT 1 FROM spill_preference f WHERE f.user_id = p.author_id AND NOT f.reaction_notifications)
                ON CONFLICT DO NOTHING`, [viewer, postId]);
            }
          });
        } else {
          await db.query(`DELETE FROM spill_post_reaction WHERE user_id = $1 AND post_id = $2`, [viewer, postId]);
        }
        break;
      }
      case "replyReaction": {
        if (!validId(body.replyId) || typeof body.enabled !== "boolean") return invalid();
        if (body.enabled) {
          await db.query(`INSERT INTO spill_reply_reaction (user_id, reply_id) SELECT $1, r.id
            FROM spill_reply r JOIN spill_post p ON p.id = r.post_id WHERE p.id = $2 AND r.id = $3
            AND p.deleted_at IS NULL AND r.deleted_at IS NULL ON CONFLICT DO NOTHING`, [viewer, postId, body.replyId]);
        } else {
          await db.query(`DELETE FROM spill_reply_reaction WHERE user_id = $1 AND reply_id IN
            (SELECT id FROM spill_reply WHERE post_id = $2 AND id = $3)`, [viewer, postId, body.replyId]);
        }
        break;
      }
      case "bookmark": {
        if (typeof body.enabled !== "boolean") return invalid();
        if (body.enabled) {
          await db.query(`INSERT INTO spill_bookmark (user_id, post_id) SELECT $1, id FROM spill_post
            WHERE id = $2 AND deleted_at IS NULL ON CONFLICT DO NOTHING`, [viewer, postId]);
        } else {
          await db.query(`DELETE FROM spill_bookmark WHERE user_id = $1 AND post_id = $2`, [viewer, postId]);
        }
        break;
      }
      case "vote": {
        const option = body.option;
        if (typeof option !== "number" || !Number.isInteger(option) || option < 0 || option > 3) return invalid();
        await db.query(`INSERT INTO spill_vote (user_id, post_id, option_index) SELECT $1, id, $3::smallint FROM spill_post
          WHERE id = $2 AND deleted_at IS NULL AND cardinality(poll_options) > $3::smallint ON CONFLICT DO NOTHING`, [viewer, postId, option]);
        break;
      }
      case "report": {
        if (!isReportReason(body.reason)) return invalid();
        const replyId = body.replyId ?? null;
        if (replyId !== null && !validId(replyId)) return invalid();
        const { rowCount } = await db.query(`INSERT INTO spill_report (reporter_id, post_id, reply_id, reason)
          SELECT $1, p.id, $4, $3 FROM spill_post p LEFT JOIN spill_reply r ON r.post_id = p.id AND r.id = $4
          WHERE p.id = $2 AND p.deleted_at IS NULL AND (($4::uuid IS NULL AND p.author_id <> $1)
            OR (r.id IS NOT NULL AND r.author_id <> $1 AND r.deleted_at IS NULL))
          ON CONFLICT DO NOTHING`, [viewer, postId, body.reason, replyId]);
        if (!rowCount) return error(409, "REPORT_UNAVAILABLE", "This item already has an open report from you or is unavailable.");
        break;
      }
      default: return invalid();
    }
    return new Response(null, { status: 204 });
  } catch (failure) {
    const code = typeof failure === "object" && failure !== null && "code" in failure ? failure.code : undefined;
    console.warn("Spill community write failed.", typeof code === "string" ? code : failure instanceof Error ? failure.name : "UnknownError");
    return error(503, "UNAVAILABLE", "Spill data is temporarily unavailable.");
  }
}
