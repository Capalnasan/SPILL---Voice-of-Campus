import type { PoolClient } from "pg";
import { getDatabase } from "./db";
import { relativeTime } from "./community";
import { countPendingReveals, listRevealForReports, type RevealRequestView } from "./reveal";

export type ModerationAction = "remove" | "dismiss" | "suspend" | "restore" | "warn";
export type ModerationQueueStatus = "open" | "reviewed" | "reveals";

export type ModerationHistoryEntry = {
  action: string;
  date: string;
  moderator?: string;
  note?: string;
};

export type ModerationItem = {
  id: string;
  reason: string;
  content: string;
  author: string;
  status: "open" | "resolved" | "dismissed";
  target: "spill" | "reply" | "account";
  anonymousPost: boolean;
  postId: string | null;
  image: string | null;
  contentNote: string | null;
  pollOptions: string[] | null;
  parentPostContent: string | null;
  targetDeleted: boolean;
  reveal: RevealRequestView | null;
  restorable: boolean;
  canSuspendRevealedAuthor: boolean;
  authorSuspended: boolean;
  authorRestorable: boolean;
  history: ModerationHistoryEntry[];
  severity: "high" | "medium" | "low";
  reportedBy: string;
  age: string;
  context: string;
};

type ModerationRow = {
  id: string;
  status: "open" | "resolved" | "dismissed";
  reason: string;
  created_at: Date;
  target: "spill" | "reply" | "account";
  anonymous_post: boolean;
  post_id: string | null;
  content: string;
  author: string;
  content_note: string | null;
  poll_options: string[] | null;
  parent_post_content: string | null;
  post_deleted: boolean;
  reply_deleted: boolean;
  account_deleted: boolean;
  has_image: boolean;
  post_author_id: string | null;
  post_author_email: string | null;
  post_author_suspended_by: string | null;
  post_author_deleted_at: Date | null;
  reveal_approved: boolean;
  restorable: boolean;
  report_count: number;
  history: Array<{ action: string; date: string; moderator?: string; note?: string }>;
};

export async function listModeration(
  status: ModerationQueueStatus,
  before: string | null,
  query: string,
  revealViewer?: {
    id: string;
    authorized: boolean;
    onlyAnonymousSpills?: boolean;
    protectedEmails?: string[];
  },
) {
  const onlyAnonymousSpills = Boolean(revealViewer?.onlyAnonymousSpills);
  const canModerateQueue = !onlyAnonymousSpills;
  const protectedEmails = (revealViewer?.protectedEmails ?? []).map((email) => email.toLowerCase());
  const db = getDatabase();
  const isReveals = status === "reveals";

  const baseSelect = `
    SELECT r.id, r.status, r.reason, r.created_at,
      CASE WHEN r.account_id IS NOT NULL THEN 'account' WHEN r.reply_id IS NOT NULL THEN 'reply' ELSE 'spill' END AS target,
      coalesce(post.anonymous, false) AS anonymous_post,
      r.post_id,
      coalesce(reply.content, post.content, 'Account report') AS content,
      CASE WHEN r.reply_id IS NULL AND post.anonymous THEN 'Anonymous' ELSE owner.name END AS author,
      post.content_note,
      post.poll_options,
      CASE WHEN r.reply_id IS NOT NULL THEN post.content ELSE NULL END AS parent_post_content,
      (post.deleted_at IS NOT NULL) AS post_deleted,
      (reply.deleted_at IS NOT NULL) AS reply_deleted,
      (restriction.deleted_at IS NOT NULL) AS account_deleted,
      EXISTS (SELECT 1 FROM spill_post_image i WHERE i.post_id = r.post_id) AS has_image,
      post.author_id AS post_author_id,
      owner.email AS post_author_email,
      post_restriction.suspended_by_report AS post_author_suspended_by,
      post_restriction.deleted_at AS post_author_deleted_at,
      EXISTS (
        SELECT 1
        FROM spill_identity_reveal_request req
        WHERE req.report_id = r.id
          AND req.status = 'approved'
          AND (
            SELECT count(*)::int
            FROM spill_identity_reveal_approval a
            WHERE a.request_id = req.id AND a.decision = 'approve'
          ) >= 3
      ) AS reveal_approved,
      ((CASE
        WHEN r.account_id IS NOT NULL THEN CASE WHEN restriction.deleted_at IS NULL THEN restriction.suspended_by_report ELSE NULL END
        WHEN r.reply_id IS NOT NULL THEN reply.removed_by_report
        ELSE post.removed_by_report
      END) = r.id) AS restorable,
      (
        SELECT count(*)::int
        FROM spill_report r2
        WHERE r2.status = r.status
          AND (
            (r.account_id IS NOT NULL AND r2.account_id = r.account_id)
            OR (r.reply_id IS NOT NULL AND r2.reply_id = r.reply_id)
            OR (r.post_id IS NOT NULL AND r.reply_id IS NULL AND r2.post_id = r.post_id AND r2.reply_id IS NULL)
          )
      ) AS report_count,
      coalesce(history.actions, '[]'::json) AS history
    FROM spill_report r
    LEFT JOIN spill_post post ON post.id = r.post_id
    LEFT JOIN spill_reply reply ON reply.id = r.reply_id
    JOIN "user" owner ON owner.id = coalesce(r.account_id, reply.author_id, post.author_id)
    LEFT JOIN spill_account_status restriction ON restriction.user_id = r.account_id
    LEFT JOIN spill_account_status post_restriction ON post_restriction.user_id = post.author_id
    ${isReveals ? `JOIN LATERAL (
      SELECT req.status, req.created_at
      FROM spill_identity_reveal_request req
      WHERE req.report_id = r.id
      ORDER BY req.created_at DESC, req.id DESC
      LIMIT 1
    ) latest_reveal ON true` : ""}
    LEFT JOIN LATERAL (
      SELECT json_agg(
        json_build_object(
          'action', e.action,
          'date', e.created_at,
          'moderator', coalesce(mod_u.name, 'moderator'),
          'note', e.note
        ) ORDER BY e.id DESC
      ) AS actions
      FROM spill_moderation_event e
      LEFT JOIN "user" mod_u ON mod_u.id = e.moderator_id
      WHERE e.report_id = r.id
    ) history ON true`;

  const mainPromise = isReveals
    ? db.query<ModerationRow>(
        `${baseSelect}
         WHERE ($1::uuid IS NULL OR (
             -(CASE WHEN latest_reveal.status = 'pending' THEN 0 WHEN latest_reveal.status = 'approved' THEN 1 ELSE 2 END),
             latest_reveal.created_at,
             r.id
           ) < (
             SELECT
               -(CASE WHEN lr2.status = 'pending' THEN 0 WHEN lr2.status = 'approved' THEN 1 ELSE 2 END),
               lr2.created_at,
               lr2.report_id
             FROM spill_identity_reveal_request lr2
             WHERE lr2.report_id = $1
             ORDER BY lr2.created_at DESC, lr2.id DESC
             LIMIT 1
           ))
           AND ($2 = '' OR strpos(lower(concat_ws(' ', r.reason, r.id, reply.content, post.content, post.content_note,
             CASE WHEN r.reply_id IS NULL AND post.anonymous THEN 'Anonymous' ELSE owner.name END)), lower($2)) > 0)
           AND ($3::boolean = false OR (r.post_id IS NOT NULL AND r.reply_id IS NULL AND post.anonymous = true))
         ORDER BY
           (CASE WHEN latest_reveal.status = 'pending' THEN 0 WHEN latest_reveal.status = 'approved' THEN 1 ELSE 2 END) ASC,
           latest_reveal.created_at DESC,
           r.id DESC
         LIMIT 26`,
        [before, query, onlyAnonymousSpills],
      )
    : db.query<ModerationRow>(
        `${baseSelect}
         WHERE (r.status = 'open') = $1
           AND ($2::uuid IS NULL OR (r.created_at, r.id) < (SELECT created_at, id FROM spill_report WHERE id = $2))
           AND ($3 = '' OR strpos(lower(concat_ws(' ', r.reason, r.id, reply.content, post.content, post.content_note,
             CASE WHEN r.reply_id IS NULL AND post.anonymous THEN 'Anonymous' ELSE owner.name END)), lower($3)) > 0)
           AND ($4::boolean = false OR (r.post_id IS NOT NULL AND r.reply_id IS NULL AND post.anonymous = true))
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT 26`,
        [status === "open", before, query, onlyAnonymousSpills],
      );

  const openCountPromise = db.query<{ count: number }>(
    `SELECT count(*)::int AS count
     FROM spill_report r
     LEFT JOIN spill_post post ON post.id = r.post_id
     WHERE r.status = 'open'
       AND ($1::boolean = false OR (r.post_id IS NOT NULL AND r.reply_id IS NULL AND post.anonymous = true))`,
    [onlyAnonymousSpills],
  );

  const pendingRevealPromise = revealViewer?.authorized ? countPendingReveals() : Promise.resolve(0);

  const [{ rows }, openCountResult, pendingRevealCount] = await Promise.all([
    mainPromise,
    openCountPromise,
    pendingRevealPromise,
  ]);

  const pageRows = rows.slice(0, 25);
  const revealIds = revealViewer?.authorized
    ? pageRows.filter((row) => row.target === "spill" && row.anonymous_post).map((row) => row.id)
    : [];
  const revealMap = revealViewer?.authorized
    ? await listRevealForReports(revealIds, revealViewer.id, true)
    : null;

  const items: ModerationItem[] = pageRows.map((row) => {
    const time = relativeTime(row.created_at);
    const reportCount = Number(row.report_count ?? 1);
    const severity =
      row.reason === "Targeted harassment" || row.reason === "Personal information" || reportCount >= 3
        ? "high"
        : row.reason === "Spam" && reportCount < 3
          ? "low"
          : "medium";
    const reportedBy = reportCount > 1 ? `${reportCount} community members` : "1 community member";
    const reveal = revealMap ? (revealMap.get(row.id) ?? null) : null;
    const targetDeleted =
      row.target === "spill"
        ? Boolean(row.post_deleted)
        : row.target === "reply"
          ? Boolean(row.reply_deleted)
          : Boolean(row.account_deleted);
    const revealApproved = Boolean(row.reveal_approved);
    const canSuspendRevealedAuthor = Boolean(
      canModerateQueue
      && row.target === "spill"
      && row.anonymous_post
      && revealApproved
      && !row.post_author_suspended_by
      && !row.post_author_deleted_at
      && row.post_author_id
      && row.post_author_id !== revealViewer?.id
      && !protectedEmails.includes((row.post_author_email ?? "").toLowerCase()),
    );
    const authorSuspended = Boolean(canModerateQueue && revealApproved && row.post_author_suspended_by);
    const authorRestorable = Boolean(
      canModerateQueue
      && revealApproved
      && row.post_author_suspended_by === row.id
      && !row.post_author_deleted_at,
    );
    const history: ModerationHistoryEntry[] = (Array.isArray(row.history) ? row.history : []).map((entry) => ({
      action: entry.action,
      date: typeof entry.date === "string" ? entry.date : String(entry.date),
      ...(entry.moderator ? { moderator: entry.moderator } : {}),
      ...(entry.note ? { note: entry.note } : {}),
    }));

    const targetLabel =
      row.target === "account"
        ? "Account report"
        : row.target === "reply"
          ? "Reply report"
          : row.anonymous_post
            ? "Anonymous spill report"
            : "Named spill report";
    const countLabel = reportCount > 1 ? `${reportCount} matching reports` : "1 matching report";
    const attachments: string[] = [];
    if (row.has_image) attachments.push("image");
    if (Array.isArray(row.poll_options) && row.poll_options.length > 0) attachments.push("poll");
    if (row.content_note) attachments.push("content note");
    const contextParts = [targetLabel, countLabel];
    if (attachments.length > 0) contextParts.push(`includes ${attachments.join(", ")}`);
    if (targetDeleted) contextParts.push(row.target === "account" ? "account deleted" : "content removed");
    if (revealViewer?.authorized && reveal) {
      contextParts.push(
        reveal.status === "pending"
          ? `reveal pending (${reveal.approvalsCount}/${reveal.requiredApprovals})`
          : reveal.status === "approved"
            ? "reveal approved (3/3)"
            : "reveal rejected",
      );
    }

    return {
      id: row.id,
      reason: row.reason,
      content: row.content,
      author: row.author,
      status: row.status,
      target: row.target,
      anonymousPost: Boolean(row.anonymous_post),
      postId: row.post_id ?? null,
      image: row.has_image && row.post_id ? `/api/media/${row.post_id}` : null,
      contentNote: row.content_note ?? null,
      pollOptions: Array.isArray(row.poll_options) ? row.poll_options : null,
      parentPostContent: row.parent_post_content ?? null,
      targetDeleted,
      reveal,
      restorable: Boolean(row.restorable),
      canSuspendRevealedAuthor,
      authorSuspended,
      authorRestorable,
      history,
      severity,
      reportedBy,
      age: time === "now" ? "Just now" : `${time} ago`,
      context: `${contextParts.join(" · ")}.`,
    };
  });

  return {
    items,
    nextCursor: rows.length > 25 ? rows[24].id : null,
    openCount: openCountResult.rows[0]?.count ?? 0,
    pendingRevealCount,
  };
}

async function logModerationEvents(
  client: PoolClient,
  reportIds: string[],
  moderatorId: string,
  action: ModerationAction,
  note: string,
) {
  if (!reportIds.length) return;
  await client.query(
    `INSERT INTO spill_moderation_event (report_id, moderator_id, action, note)
     SELECT id, $2, $3, $4 FROM unnest($1::uuid[]) AS id`,
    [reportIds, moderatorId, action, note],
  );
}

async function insertSafetyNotifications(
  client: PoolClient,
  userIds: string[],
  moderatorId: string,
  postId: string | null,
  message: string,
  href: string,
) {
  const uniqueIds = [...new Set(userIds)].filter((id) => Boolean(id) && id !== moderatorId);
  if (!uniqueIds.length) return;
  await client.query(
    `INSERT INTO spill_notification (user_id, actor_id, post_id, kind, message, href)
     SELECT u.id, $2, $3, 'safety', $4, $5
     FROM "user" u
     LEFT JOIN spill_account_status s ON s.user_id = u.id
     WHERE u.id = ANY($1::text[])
       AND (s.user_id IS NULL OR s.deleted_at IS NULL)`,
    [uniqueIds, moderatorId, postId, message.slice(0, 300), href],
  );
}

type ReportLockRow = {
  id: string;
  post_id: string | null;
  reply_id: string | null;
  account_id: string | null;
  reporter_id: string;
  status: "open" | "resolved" | "dismissed";
  target_email: string | null;
  post_author_id: string | null;
  post_author_email: string | null;
  post_anonymous: boolean | null;
  reply_author_id: string | null;
  reveal_approved: boolean;
};

export async function reviewReport(
  reportId: string,
  moderator: string,
  action: ModerationAction,
  protectedEmails: string[],
  note = "",
  restoreTarget?: "content" | "account",
) {
  const cleanedNote = note.trim().slice(0, 300);
  const protectedSet = new Set(protectedEmails.map((email) => email.toLowerCase()));
  const client = await getDatabase().connect();
  try {
    await client.query("BEGIN");
    const { rows: [report] } = await client.query<ReportLockRow>(
      `SELECT
        r.*,
        u.email AS target_email,
        post.author_id AS post_author_id,
        post_u.email AS post_author_email,
        post.anonymous AS post_anonymous,
        reply.author_id AS reply_author_id,
        EXISTS (
          SELECT 1
          FROM spill_identity_reveal_request req
          WHERE req.report_id = r.id
            AND req.status = 'approved'
            AND (
              SELECT count(*)::int
              FROM spill_identity_reveal_approval a
              WHERE a.request_id = req.id AND a.decision = 'approve'
            ) >= 3
        ) AS reveal_approved
       FROM spill_report r
       LEFT JOIN "user" u ON u.id = r.account_id
       LEFT JOIN spill_post post ON post.id = r.post_id
       LEFT JOIN "user" post_u ON post_u.id = post.author_id
       LEFT JOIN spill_reply reply ON reply.id = r.reply_id
       WHERE r.id = $1
       FOR UPDATE OF r`,
      [reportId],
    );

    const isRevealApprovedSpill = Boolean(
      report && !report.account_id && report.post_id && !report.reply_id && report.reveal_approved,
    );
    const statusAllowed = report
      ? action === "restore"
        ? report.status === "resolved"
        : action === "suspend" && isRevealApprovedSpill
          ? report.status === "open" || report.status === "resolved"
          : report.status === "open"
      : false;

    if (!report || !statusAllowed) {
      await client.query("ROLLBACK");
      return false;
    }

    if (action === "dismiss") {
      await client.query(
        `UPDATE spill_report SET status = 'dismissed', reviewer_id = $2, reviewed_at = now() WHERE id = $1`,
        [reportId, moderator],
      );
      await logModerationEvents(client, [reportId], moderator, "dismiss", cleanedNote);
      await client.query("COMMIT");
      return true;
    }

    if (action === "remove") {
      if (!report.post_id) {
        await client.query("ROLLBACK");
        return false;
      }
      const table = report.reply_id ? "spill_reply" : "spill_post";
      const targetId = report.reply_id ?? report.post_id;
      const result = await client.query(
        `UPDATE ${table} SET deleted_at = now(), removed_by_report = $2 WHERE id = $1 AND deleted_at IS NULL`,
        [targetId, reportId],
      );
      if (!result.rowCount) {
        await client.query("ROLLBACK");
        return false;
      }

      const resolved = report.reply_id
        ? await client.query<{ id: string; reporter_id: string }>(
            `UPDATE spill_report SET status = 'resolved', reviewer_id = $2, reviewed_at = now()
             WHERE reply_id = $1 AND status = 'open'
             RETURNING id, reporter_id`,
            [report.reply_id, moderator],
          )
        : await client.query<{ id: string; reporter_id: string }>(
            `UPDATE spill_report SET status = 'resolved', reviewer_id = $2, reviewed_at = now()
             WHERE post_id = $1 AND reply_id IS NULL AND status = 'open'
             RETURNING id, reporter_id`,
            [report.post_id, moderator],
          );

      const resolvedIds = resolved.rows.map((row) => row.id);
      await logModerationEvents(client, resolvedIds, moderator, "remove", cleanedNote);

      const authorId = report.reply_id ? report.reply_author_id : report.post_author_id;
      const contentLabel = report.reply_id ? "reply" : "spill";
      const targetHref = report.reply_id ? `/post/${report.post_id}` : "/community-rules";
      if (authorId) {
        const authorMsg = cleanedNote
          ? `Your ${contentLabel} was removed: ${cleanedNote}`
          : `Your ${contentLabel} was removed by moderation for violating community rules.`;
        await insertSafetyNotifications(client, [authorId], moderator, report.post_id, authorMsg, targetHref);
      }

      const reporterIds = resolved.rows
        .map((row) => row.reporter_id)
        .filter((id) => id !== authorId);
      await insertSafetyNotifications(
        client,
        reporterIds,
        moderator,
        report.post_id,
        "Action was taken on content you reported. Thank you for helping keep Spill safe.",
        targetHref,
      );

      await client.query("COMMIT");
      return true;
    }

    if (action === "warn") {
      const targetUserId = report.account_id
        ? report.account_id
        : report.reply_id
          ? report.reply_author_id
          : report.post_author_id;
      if (!targetUserId) {
        await client.query("ROLLBACK");
        return false;
      }

      const resolved = report.account_id
        ? await client.query<{ id: string }>(
            `UPDATE spill_report SET status = 'resolved', reviewer_id = $2, reviewed_at = now()
             WHERE account_id = $1 AND status = 'open'
             RETURNING id`,
            [report.account_id, moderator],
          )
        : report.reply_id
          ? await client.query<{ id: string }>(
              `UPDATE spill_report SET status = 'resolved', reviewer_id = $2, reviewed_at = now()
               WHERE reply_id = $1 AND status = 'open'
               RETURNING id`,
              [report.reply_id, moderator],
            )
          : await client.query<{ id: string }>(
              `UPDATE spill_report SET status = 'resolved', reviewer_id = $2, reviewed_at = now()
               WHERE post_id = $1 AND reply_id IS NULL AND status = 'open'
               RETURNING id`,
              [report.post_id, moderator],
            );

      await logModerationEvents(
        client,
        resolved.rows.map((row) => row.id),
        moderator,
        "warn",
        cleanedNote,
      );

      const warnMessage = cleanedNote
        ? `Moderator warning: ${cleanedNote}`
        : "You received a moderation warning for violating community rules.";
      const warnHref = report.post_id ? `/post/${report.post_id}` : "/community-rules";
      await insertSafetyNotifications(client, [targetUserId], moderator, report.post_id, warnMessage, warnHref);

      await client.query("COMMIT");
      return true;
    }

    if (action === "suspend") {
      if (report.account_id) {
        if (
          report.account_id === moderator
          || protectedSet.has((report.target_email ?? "").toLowerCase())
        ) {
          await client.query("ROLLBACK");
          return false;
        }
        const result = await client.query(
          `INSERT INTO spill_account_status (user_id, suspended_by_report) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE SET suspended_by_report = EXCLUDED.suspended_by_report
           WHERE spill_account_status.deleted_at IS NULL AND spill_account_status.suspended_by_report IS NULL`,
          [report.account_id, reportId],
        );
        if (!result.rowCount) {
          await client.query("ROLLBACK");
          return false;
        }
        await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [report.account_id]);
        const resolved = await client.query<{ id: string; reporter_id: string }>(
          `UPDATE spill_report SET status = 'resolved', reviewer_id = $2, reviewed_at = now()
           WHERE account_id = $1 AND status = 'open'
           RETURNING id, reporter_id`,
          [report.account_id, moderator],
        );
        await logModerationEvents(
          client,
          resolved.rows.map((row) => row.id),
          moderator,
          "suspend",
          cleanedNote,
        );
        await insertSafetyNotifications(
          client,
          resolved.rows.map((row) => row.reporter_id),
          moderator,
          null,
          "Action was taken on an account you reported. Thank you for helping keep Spill safe.",
          "/community-rules",
        );
        await client.query("COMMIT");
        return true;
      }

      if (isRevealApprovedSpill && report.post_author_id) {
        if (
          report.post_author_id === moderator
          || protectedSet.has((report.post_author_email ?? "").toLowerCase())
        ) {
          await client.query("ROLLBACK");
          return false;
        }
        const result = await client.query(
          `INSERT INTO spill_account_status (user_id, suspended_by_report) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE SET suspended_by_report = EXCLUDED.suspended_by_report
           WHERE spill_account_status.deleted_at IS NULL AND spill_account_status.suspended_by_report IS NULL`,
          [report.post_author_id, reportId],
        );
        if (!result.rowCount) {
          await client.query("ROLLBACK");
          return false;
        }
        await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [report.post_author_id]);
        const resolved = await client.query<{ id: string; reporter_id: string }>(
          `UPDATE spill_report SET status = 'resolved', reviewer_id = $2, reviewed_at = now()
           WHERE post_id = $1 AND reply_id IS NULL AND status = 'open'
           RETURNING id, reporter_id`,
          [report.post_id, moderator],
        );
        const resolvedIds = resolved.rows.map((row) => row.id);
        const eventReportIds = resolvedIds.includes(reportId) ? resolvedIds : [reportId, ...resolvedIds];
        await logModerationEvents(client, eventReportIds, moderator, "suspend", cleanedNote);
        if (resolved.rows.length > 0) {
          await insertSafetyNotifications(
            client,
            resolved.rows.map((row) => row.reporter_id),
            moderator,
            report.post_id,
            "Action was taken on content you reported. Thank you for helping keep Spill safe.",
            "/community-rules",
          );
        }
        await client.query("COMMIT");
        return true;
      }

      await client.query("ROLLBACK");
      return false;
    }

    if (action === "restore") {
      let updated = false;
      if (report.account_id) {
        if (restoreTarget === "content") {
          await client.query("ROLLBACK");
          return false;
        }
        const result = await client.query(
          `UPDATE spill_account_status SET suspended_by_report = NULL
           WHERE user_id = $1 AND suspended_by_report = $2 AND deleted_at IS NULL`,
          [report.account_id, reportId],
        );
        updated = Boolean(result.rowCount);
      } else if (report.post_id) {
        if (restoreTarget === "account") {
          if (isRevealApprovedSpill && report.post_author_id) {
            const result = await client.query(
              `UPDATE spill_account_status SET suspended_by_report = NULL
               WHERE user_id = $1 AND suspended_by_report = $2 AND deleted_at IS NULL`,
              [report.post_author_id, reportId],
            );
            updated = Boolean(result.rowCount);
          }
        } else {
          const table = report.reply_id ? "spill_reply" : "spill_post";
          const targetId = report.reply_id ?? report.post_id;
          const contentResult = await client.query(
            `UPDATE ${table} SET deleted_at = NULL, removed_by_report = NULL WHERE id = $1 AND removed_by_report = $2`,
            [targetId, reportId],
          );
          updated = Boolean(contentResult.rowCount);
          if (!updated && !restoreTarget && isRevealApprovedSpill && report.post_author_id) {
            const accountResult = await client.query(
              `UPDATE spill_account_status SET suspended_by_report = NULL
               WHERE user_id = $1 AND suspended_by_report = $2 AND deleted_at IS NULL`,
              [report.post_author_id, reportId],
            );
            updated = Boolean(accountResult.rowCount);
          }
        }
      }

      if (!updated) {
        await client.query("ROLLBACK");
        return false;
      }
      await logModerationEvents(client, [reportId], moderator, "restore", cleanedNote);
      await client.query("COMMIT");
      return true;
    }

    await client.query("ROLLBACK");
    return false;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
