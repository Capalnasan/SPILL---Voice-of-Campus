import type { PoolClient } from "pg";
import { revealApproverEmails } from "./auth";
import { getDatabase } from "./db";

export const REQUIRED_REVEAL_APPROVALS = 3;

export type RevealAuditEntry = {
  event: "requested" | "approved" | "rejected" | "revealed" | "viewed";
  actor: string;
  detail: string;
  date: string;
};

export type RevealAttemptSummary = {
  id: string;
  status: "pending" | "approved" | "rejected";
  reason: string;
  certificateRef?: string | null;
  createdAt: string;
  resolvedAt: string | null;
  audit: RevealAuditEntry[];
};

export type RevealRequestView = {
  id: string;
  status: "pending" | "approved" | "rejected";
  reason: string;
  certificateRef?: string | null;
  approvalsCount: number;
  requiredApprovals: number;
  viewerDecision: "approve" | "reject" | null;
  createdAt: string;
  resolvedAt: string | null;
  revealedIdentity: { handle: string; email: string } | null;
  audit: RevealAuditEntry[];
  previousAttempts?: RevealAttemptSummary[];
};

export type RevealMutationResult =
  | { ok: true }
  | { ok: false; status: 403 | 404 | 409; code: string; message: string };

export type RevealViewResult =
  | { ok: true; revealedIdentity: { handle: string; email: string } }
  | { ok: false; status: 404 | 409; code: string; message: string };

type RevealRow = {
  id: string;
  report_id: string;
  status: "pending" | "approved" | "rejected";
  reason: string;
  certificate_ref: string | null;
  created_at: Date | string;
  resolved_at: Date | string | null;
  approvals_count: number;
  viewer_decision: "approve" | "reject" | null;
  audit: RevealAuditEntry[] | null;
};

function toIsoDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

async function notifyOtherKeyholders(
  client: PoolClient,
  actorId: string,
  excludedAuthorId: string,
  postId: string | null,
  message: string,
) {
  const emails = revealApproverEmails();
  if (!emails.length) return;
  const { rows } = await client.query<{ id: string }>(
    `SELECT u.id
     FROM "user" u
     LEFT JOIN spill_account_status s ON s.user_id = u.id
     WHERE lower(u.email) = ANY($1::text[])
       AND u."emailVerified" = true
       AND u.id <> $2
       AND u.id <> $3
       AND (s.user_id IS NULL OR (s.suspended_by_report IS NULL AND s.deleted_at IS NULL))`,
    [emails, actorId, excludedAuthorId],
  );
  if (!rows.length) return;
  await client.query(
    `INSERT INTO spill_notification (user_id, actor_id, post_id, kind, message, href)
     SELECT id, $2, $3, 'safety', $4, '/admin?tab=reveals'
     FROM unnest($1::text[]) AS id`,
    [rows.map((row) => row.id), actorId, postId, message.slice(0, 300)],
  );
}

export async function countPendingReveals(): Promise<number> {
  const { rows } = await getDatabase().query<{ count: number }>(
    `SELECT count(*)::int AS count FROM spill_identity_reveal_request WHERE status = 'pending'`,
  );
  return rows[0]?.count ?? 0;
}

export async function listRevealForReports(
  reportIds: string[],
  viewerId: string,
  authorized: boolean,
): Promise<Map<string, RevealRequestView>> {
  const result = new Map<string, RevealRequestView>();
  if (!authorized || !reportIds.length) return result;

  const { rows } = await getDatabase().query<RevealRow>(
    `SELECT
      req.id,
      req.report_id,
      req.status,
      req.reason,
      req.certificate_ref,
      req.created_at,
      req.resolved_at,
      coalesce(approvals.approvals_count, 0)::int AS approvals_count,
      approvals.viewer_decision,
      coalesce(audit_log.entries, '[]'::json) AS audit
    FROM spill_identity_reveal_request req
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE a.decision = 'approve')::int AS approvals_count,
        max(a.decision) FILTER (WHERE a.approver_id = $2) AS viewer_decision
      FROM spill_identity_reveal_approval a
      WHERE a.request_id = req.id
    ) approvals ON true
    LEFT JOIN LATERAL (
      SELECT json_agg(
        json_build_object(
          'event', aud.event,
          'actor', actor.name,
          'detail', aud.detail,
          'date', aud.created_at
        )
        ORDER BY aud.id ASC
      ) AS entries
      FROM spill_identity_reveal_audit aud
      JOIN "user" actor ON actor.id = aud.actor_id
      WHERE aud.request_id = req.id
    ) audit_log ON true
    WHERE req.report_id = ANY($1::uuid[])
    ORDER BY req.report_id, req.created_at DESC, req.id DESC`,
    [reportIds, viewerId],
  );

  for (const row of rows) {
    const existing = result.get(row.report_id);
    const createdAt = toIsoDate(row.created_at);
    const resolvedAt = row.resolved_at ? toIsoDate(row.resolved_at) : null;
    const audit = Array.isArray(row.audit) ? row.audit : [];
    if (!existing) {
      result.set(row.report_id, {
        id: row.id,
        status: row.status,
        reason: row.reason,
        certificateRef: row.certificate_ref ?? null,
        approvalsCount: row.approvals_count,
        requiredApprovals: REQUIRED_REVEAL_APPROVALS,
        viewerDecision: row.viewer_decision ?? null,
        createdAt,
        resolvedAt,
        revealedIdentity: null,
        audit,
      });
    } else {
      const attempt: RevealAttemptSummary = {
        id: row.id,
        status: row.status,
        reason: row.reason,
        certificateRef: row.certificate_ref ?? null,
        createdAt,
        resolvedAt,
        audit,
      };
      if (!existing.previousAttempts) {
        existing.previousAttempts = [attempt];
      } else {
        existing.previousAttempts.push(attempt);
      }
    }
  }

  return result;
}

export async function requestIdentityReveal(
  reportId: string,
  actorId: string,
  reason: string,
  certificateRef?: string | null,
): Promise<RevealMutationResult> {
  const cleanedReason = reason.trim();
  const cleanedCert = certificateRef?.trim() || null;
  const requestAuditDetail = cleanedCert ? `[Cert: ${cleanedCert}] ${cleanedReason}`.slice(0, 500) : cleanedReason;
  const client = await getDatabase().connect();
  try {
    await client.query("BEGIN");

    const { rows: [report] } = await client.query<{ id: string; post_id: string | null; author_id: string }>(
      `SELECT r.id, r.post_id, p.author_id
       FROM spill_report r
       JOIN spill_post p ON p.id = r.post_id
       WHERE r.id = $1
         AND r.post_id IS NOT NULL
         AND r.reply_id IS NULL
         AND p.anonymous = true
       FOR UPDATE OF r`,
      [reportId],
    );

    if (!report || !report.post_id) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 404,
        code: "NOT_FOUND",
        message: "This report does not target an anonymous spill.",
      };
    }

    if (report.author_id === actorId) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 403,
        code: "CONFLICT_OF_INTEREST",
        message: "You cannot initiate a reveal request on your own spill.",
      };
    }

    const { rowCount: existingCount } = await client.query(
      `SELECT 1 FROM spill_identity_reveal_request
       WHERE report_id = $1 AND status IN ('pending', 'approved')`,
      [reportId],
    );

    if (existingCount) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        code: "REVEAL_EXISTS",
        message: "An active identity reveal request already exists for this report.",
      };
    }

    const { rows: [created] } = await client.query<{ id: string }>(
      `INSERT INTO spill_identity_reveal_request (report_id, post_id, requested_by, reason, certificate_ref)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [reportId, report.post_id, actorId, cleanedReason, cleanedCert],
    );

    await client.query(
      `INSERT INTO spill_identity_reveal_approval (request_id, approver_id, decision, note)
       VALUES ($1, $2, 'approve', '')`,
      [created.id, actorId],
    );

    await client.query(
      `INSERT INTO spill_identity_reveal_audit (request_id, actor_id, event, detail)
       VALUES ($1, $2, 'requested', $3), ($1, $2, 'approved', 'Initial requester approval')`,
      [created.id, actorId, requestAuditDetail],
    );

    await notifyOtherKeyholders(
      client,
      actorId,
      report.author_id,
      report.post_id,
      "Three-key identity reveal requested (1/3 approvals). Review in Keyholder desk.",
    );

    await client.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function decideIdentityReveal(
  requestId: string,
  actorId: string,
  decision: "approve" | "reject",
  note: string,
): Promise<RevealMutationResult> {
  const cleanedNote = note.trim();
  const client = await getDatabase().connect();
  try {
    await client.query("BEGIN");

    const { rows: [requestRow] } = await client.query<{ id: string; status: string; post_id: string; author_id: string }>(
      `SELECT req.id, req.status, req.post_id, p.author_id
       FROM spill_identity_reveal_request req
       JOIN spill_post p ON p.id = req.post_id
       WHERE req.id = $1
       FOR UPDATE OF req`,
      [requestId],
    );

    if (!requestRow) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 404,
        code: "NOT_FOUND",
        message: "Reveal request not found.",
      };
    }

    if (requestRow.author_id === actorId) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 403,
        code: "CONFLICT_OF_INTEREST",
        message: "You cannot decide a reveal request on your own spill.",
      };
    }

    if (requestRow.status !== "pending") {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        code: "REVEAL_RESOLVED",
        message: "This reveal request is already resolved.",
      };
    }

    const { rowCount: insertedApproval } = await client.query(
      `INSERT INTO spill_identity_reveal_approval (request_id, approver_id, decision, note)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [requestId, actorId, decision, cleanedNote],
    );

    if (!insertedApproval) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        code: "ALREADY_DECIDED",
        message: "You have already recorded a decision on this reveal request.",
      };
    }

    await client.query(
      `INSERT INTO spill_identity_reveal_audit (request_id, actor_id, event, detail)
       VALUES ($1, $2, $3, $4)`,
      [requestId, actorId, decision === "approve" ? "approved" : "rejected", cleanedNote],
    );

    if (decision === "reject") {
      await client.query(
        `UPDATE spill_identity_reveal_request
         SET status = 'rejected', resolved_at = now()
         WHERE id = $1`,
        [requestId],
      );
    } else {
      const { rows: [countRow] } = await client.query<{ approvals_count: number }>(
        `SELECT count(*)::int AS approvals_count
         FROM spill_identity_reveal_approval
         WHERE request_id = $1 AND decision = 'approve'`,
        [requestId],
      );

      if ((countRow?.approvals_count ?? 0) >= REQUIRED_REVEAL_APPROVALS) {
        await client.query(
          `UPDATE spill_identity_reveal_request
           SET status = 'approved', resolved_at = now()
           WHERE id = $1`,
          [requestId],
        );
        await client.query(
          `INSERT INTO spill_identity_reveal_audit (request_id, actor_id, event, detail)
           VALUES ($1, $2, 'revealed', 'Three independent approvals recorded.')`,
          [requestId, actorId],
        );
        await notifyOtherKeyholders(
          client,
          actorId,
          requestRow.author_id,
          requestRow.post_id,
          "Three-key identity reveal approved (3/3).",
        );
      }
    }

    await client.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function viewRevealedIdentity(requestId: string, actorId: string): Promise<RevealViewResult> {
  const client = await getDatabase().connect();
  try {
    await client.query("BEGIN");

    const { rows: [row] } = await client.query<{
      id: string;
      status: string;
      resolved_handle: string;
      resolved_email: string;
    }>(
      `SELECT
        req.id,
        req.status,
        coalesce(sealed.original_handle, author.name) AS resolved_handle,
        coalesce(sealed.original_email, author.email) AS resolved_email
       FROM spill_identity_reveal_request req
       JOIN spill_post post ON post.id = req.post_id
       JOIN "user" author ON author.id = post.author_id
       LEFT JOIN spill_sealed_identity sealed ON sealed.user_id = post.author_id
       WHERE req.id = $1
       FOR UPDATE OF req`,
      [requestId],
    );

    if (!row) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 404,
        code: "NOT_FOUND",
        message: "Reveal request not found.",
      };
    }

    const { rows: [countRow] } = await client.query<{ approvals_count: number }>(
      `SELECT count(*)::int AS approvals_count
       FROM spill_identity_reveal_approval
       WHERE request_id = $1 AND decision = 'approve'`,
      [requestId],
    );

    if (row.status !== "approved" || (countRow?.approvals_count ?? 0) < REQUIRED_REVEAL_APPROVALS) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        code: "REVEAL_NOT_APPROVED",
        message: "This reveal request has not been approved by three keyholders.",
      };
    }

    await client.query(
      `INSERT INTO spill_identity_reveal_audit (request_id, actor_id, event, detail)
       VALUES ($1, $2, 'viewed', 'Viewed revealed author identity.')`,
      [requestId, actorId],
    );

    await client.query("COMMIT");
    return {
      ok: true,
      revealedIdentity: {
        handle: row.resolved_handle,
        email: row.resolved_email,
      },
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
