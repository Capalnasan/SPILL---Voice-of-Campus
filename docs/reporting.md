# Reporting

## Weekly Report

Sent to the Quality Committee.

Includes:

- Number of issues by category
- Most frequent problems
- Anonymous examples
- Emerging concerns

## Monthly Report

Created together with the committee and sent to the Administrative Bureau.

Includes:

- Trends over time
- Major recurring issues
- Possible improvements

## Implementation Status (December 2026)

- **Private intake & updates:** Implemented in `apps/web/src/app/api/issues/route.ts`, `apps/web/src/features/issues/issues-view.tsx`, and `spill_campus_issue` / `spill_campus_issue_update` (`apps/web/scripts/community-schema.sql`), with full status/note timelines visible to reporters and sensitive submissions restricted to `SPILL_SENSITIVE_REVIEWER_EMAILS`.
- **Weekly & Monthly committee reports:** Implemented in `apps/web/src/server/issue-reports.ts` and formatted in `apps/web/src/lib/campus-issues.ts` (totals, resolution rate, average first-response hours, period-to-date category deltas, frequent problems, emerging concerns, 4-week trends, reviewer improvement notes, non-sensitive anonymous examples, and public feed topic counts), with in-app viewing and Markdown copy/download.
- **Community transparency:** Verified signed-in members can view anonymized non-sensitive reports via `GET /api/issues?communityReport=week|month` in the **Published campus report** panel on `/issues`.
- **Institutional delivery:** External email/portal routing to formal UPT committees remains an organizational pilot step outside the app.
