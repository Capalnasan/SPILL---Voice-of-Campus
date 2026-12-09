# Security and Anonymity

## Anonymity Model

Users are anonymous inside the platform, but their real identity is stored securely for serious situations.

## Three-Key Reveal Mechanism

- Three different responsible people each hold an approval role.
- Identity reveal requires all three approvals.
- A clear reason must be provided.
- Every action is written to the audit log.
- Revealed identities should be visible only to authorized roles.

## Security Goals

- Protect user identity by default.
- Prevent abuse of anonymity.
- Keep moderation decisions traceable.
- Make identity reveal rare, justified, and accountable.

## Implementation Status (December 2026)

- **Default identity protection:** Anonymous posts mask author names (`'anonymous'`), suppress follow/filter links in `apps/web/src/server/community.ts` and `apps/web/src/server/moderation.ts`, and exclude anonymous posts from public `/profile` tabs while keeping `author_id` server-side for ownership and safety enforcement.
- **Three-key reveal workflow:** Implemented in `apps/web/src/server/reveal.ts`, `apps/web/src/app/api/reveal/route.ts`, `apps/web/src/features/admin/moderation-view.tsx`, and `spill_identity_reveal_request` / `spill_identity_reveal_approval` / `spill_identity_reveal_audit`. Approvers (`SPILL_REVEAL_APPROVER_EMAILS`) are decoupled from general moderators (`canApproveReveal`), see dedicated `"Keyholder desk"` navigation when acting as standalone keyholders, filter active cases via `GET /api/community?moderation=1&status=reveals`, receive `"safety"` notifications (`/admin?tab=reveals`) when a request is opened, cannot vote on their own posts (`403 CONFLICT_OF_INTEREST`), must reach 3 independent approvals, can attach an optional `certificateRef`, must supply a `10–300` char rationale to reject (preserving prior rejected cycles in `reveal.previousAttempts`), trigger an audited `'viewed'` log entry when calling `action: "view"`, and unlock post-reveal account suspension (`reviewReport` `suspend` and `restore` with `restoreTarget: "account"`).
- **Moderation accountability, evidence & notifications:** `reviewReport` supports formal author warnings (`warn` requiring a `5–300` char `note`), records moderator `note`s in `spill_moderation_event`, bulk-resolves sibling open reports targeting the same spill, reply, or account, sends `"safety"` activity notifications (`Spill Safety`) to affected authors and reporters, and grants report-gated `/api/media/[postId]` access so moderators and keyholders can inspect reported photo evidence even after a spill is removed.
- **Sealed evidence hold:** Deleting an account (`deleteAccount` in `apps/web/src/app/api/community/route.ts`) with open reports or active/approved reveal requests preserves held content and seals the original handle/email in `spill_sealed_identity`.
- **Boundary:** The three-key workflow is a role-separated three-person authorization and audit mechanism, not cryptographic threshold key splitting.
