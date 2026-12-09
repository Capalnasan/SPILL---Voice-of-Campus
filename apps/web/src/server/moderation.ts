import { getDatabase } from "./db";
import { relativeTime } from "./community";

export type ModerationAction = "remove" | "dismiss" | "suspend" | "restore";

export async function listModeration(status: "open" | "reviewed", before: string | null, query: string) {
  const { rows } = await getDatabase().query(`
    SELECT r.id, r.status, r.reason, r.created_at,
      CASE WHEN r.account_id IS NOT NULL THEN 'account' WHEN r.reply_id IS NOT NULL THEN 'reply' ELSE 'spill' END AS target,
      coalesce(reply.content, post.content, 'Account report') AS content,
      CASE WHEN r.reply_id IS NULL AND post.anonymous THEN 'Anonymous' ELSE owner.name END AS author,
      (CASE WHEN r.account_id IS NOT NULL THEN restriction.suspended_by_report WHEN r.reply_id IS NOT NULL
        THEN reply.removed_by_report ELSE post.removed_by_report END) = r.id AS restorable,
      coalesce(history.actions, '[]'::json) AS history
    FROM spill_report r
    LEFT JOIN spill_post post ON post.id = r.post_id
    LEFT JOIN spill_reply reply ON reply.id = r.reply_id
    JOIN "user" owner ON owner.id = coalesce(r.account_id, reply.author_id, post.author_id)
    LEFT JOIN spill_account_status restriction ON restriction.user_id = r.account_id
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('action', e.action, 'date', e.created_at) ORDER BY e.id DESC) AS actions
      FROM spill_moderation_event e WHERE e.report_id = r.id
    ) history ON true
    WHERE (r.status = 'open') = $1
      AND ($2::uuid IS NULL OR (r.created_at, r.id) < (SELECT created_at, id FROM spill_report WHERE id = $2))
      AND ($3 = '' OR strpos(lower(concat_ws(' ', r.reason, r.id, reply.content, post.content,
        CASE WHEN r.reply_id IS NULL AND post.anonymous THEN 'Anonymous' ELSE owner.name END)), lower($3)) > 0)
    ORDER BY r.created_at DESC, r.id DESC LIMIT 26`, [status === "open", before, query]);

  return {
    items: rows.slice(0, 25).map((row) => {
      const time = relativeTime(row.created_at);
      return {
        id: row.id, reason: row.reason, content: row.content, author: row.author, status: row.status,
        target: row.target, restorable: Boolean(row.restorable), history: row.history,
        severity: "medium", reportedBy: "Community member", age: time === "now" ? "Just now" : `${time} ago`,
        context: "Review this report against the community rules.",
      };
    }),
    nextCursor: rows.length > 25 ? rows[24].id : null,
  };
}

export async function reviewReport(reportId: string, moderator: string, action: ModerationAction, protectedEmails: string[]) {
  const client = await getDatabase().connect();
  try {
    await client.query("BEGIN");
    const { rows: [report] } = await client.query(`SELECT r.*, u.email AS target_email
      FROM spill_report r LEFT JOIN "user" u ON u.id = r.account_id WHERE r.id = $1 FOR UPDATE OF r`, [reportId]);
    if (!report || (action === "restore" ? report.status !== "resolved" : report.status !== "open")) {
      await client.query("ROLLBACK");
      return false;
    }

    let updated = action === "dismiss";
    if (action === "suspend" && report.account_id && report.account_id !== moderator
      && !protectedEmails.includes(report.target_email?.toLowerCase())) {
      const result = await client.query(`INSERT INTO spill_account_status (user_id, suspended_by_report) VALUES ($1, $2)
        ON CONFLICT (user_id) DO UPDATE SET suspended_by_report = EXCLUDED.suspended_by_report
        WHERE spill_account_status.deleted_at IS NULL AND spill_account_status.suspended_by_report IS NULL`, [report.account_id, reportId]);
      updated = Boolean(result.rowCount);
      if (updated) await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [report.account_id]);
    }
    if (action === "restore" && report.account_id) {
      const result = await client.query(`UPDATE spill_account_status SET suspended_by_report = NULL
        WHERE user_id = $1 AND suspended_by_report = $2 AND deleted_at IS NULL`, [report.account_id, reportId]);
      updated = Boolean(result.rowCount);
    }
    if ((action === "remove" || action === "restore") && report.post_id) {
      const table = report.reply_id ? "spill_reply" : "spill_post";
      const target = report.reply_id ?? report.post_id;
      const result = action === "remove"
        ? await client.query(`UPDATE ${table} SET deleted_at = now(), removed_by_report = $2 WHERE id = $1 AND deleted_at IS NULL`, [target, reportId])
        : await client.query(`UPDATE ${table} SET deleted_at = NULL, removed_by_report = NULL WHERE id = $1 AND removed_by_report = $2`, [target, reportId]);
      updated = Boolean(result.rowCount);
    }
    if (!updated) {
      await client.query("ROLLBACK");
      return false;
    }
    if (action !== "restore") await client.query(`UPDATE spill_report SET status = $2, reviewer_id = $3, reviewed_at = now()
      WHERE id = $1`, [reportId, action === "dismiss" ? "dismissed" : "resolved", moderator]);
    await client.query(`INSERT INTO spill_moderation_event (report_id, moderator_id, action) VALUES ($1, $2, $3)`, [reportId, moderator, action]);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
