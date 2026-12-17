# Spill admin access

Start the local stack with `py run_spill.py` on Windows or `python3 run_spill.py` on macOS and Linux. The links below use the launcher's Nginx address. For a hosted instance, use its public origin for the Spill app paths.

Sign in at [Log in](http://127.0.0.1:8080/login), then open the desk directly or follow **Moderation desk** or **Keyholder desk** from [Settings](http://127.0.0.1:8080/settings).

## Moderation and reporting

| Page | Required access | What you can do |
| --- | --- | --- |
| [Reports](http://127.0.0.1:8080/admin) | Moderator or reveal keyholder | Search the open queue and view evidence, including reported text, attachments, and poll choices where available. Moderators can dismiss reports, warn authors, remove posts or replies, and suspend eligible accounts. Keyholders without moderator access see reports about anonymous spills. |
| [Review history](http://127.0.0.1:8080/admin?tab=reviewed) | Moderator or reveal keyholder | Review resolved reports and decision history. Moderators can restore eligible content and lift eligible suspensions. Keyholders without moderator access see history for reports about anonymous spills. |
| [Reveal requests](http://127.0.0.1:8080/admin?tab=reveals) | Reveal keyholder | Request an identity reveal from an eligible anonymous-spill report, vote, and inspect the audit history. After three independent approvals, **View revealed identity** displays the author's handle and email and records the access. |
| [Campus issues review desk](http://127.0.0.1:8080/issues?desk=1) | Moderator | Review private campus submissions and save status updates and notes. Preview, copy, or download weekly Markdown reports for the Quality Committee and monthly reports for the Administrative Bureau. Sensitive submissions require the sensitive reviewer permission. |

Live access requires a verified email on the applicable allowlist in `apps/web/.env.local` or the deployment environment.

| Permission | Environment variable |
| --- | --- |
| Moderator | `SPILL_MODERATOR_EMAILS` |
| Reveal keyholder | `SPILL_REVEAL_APPROVER_EMAILS` |
| Sensitive issue reviewer | Both `SPILL_MODERATOR_EMAILS` and `SPILL_SENSITIVE_REVIEWER_EMAILS` |

On a fresh local setup, add `--seed` to create the demo accounts. The default configuration gives `moderator@spill.test` moderation, sensitive review, and reveal access. `keyholder2@spill.test` and `keyholder3@spill.test` have reveal access. The demo password is `Spill-demo-2026!`. Existing allowlists govern access when reusing an existing configuration.

## Email and local tools

| Page | Access | What you can do |
| --- | --- | --- |
| [Mailpit inbox](http://127.0.0.1:8025) | Local machine access | Open captured registration verification and password reset messages, including their links. The inbox contains test mail for all accounts on the local stack and uses its own local port. |
| [Create an account](http://127.0.0.1:8080/register) | Public | Register and trigger a verification email while account email delivery is enabled. |
| [Forgot password](http://127.0.0.1:8080/forgot-password) | Public | Request a reset link for the account's email address. |
| [Reset password](http://127.0.0.1:8080/reset-password) | Valid reset token | Choose a new password from the email link. |
| [Adminer](http://127.0.0.1:8081) | Local database credentials | Inspect the local PostgreSQL database. Select **PostgreSQL**, use `postgres` as the server, `spill` as both username and database, and `spill-local` as the password. |
| [Health check](http://127.0.0.1:8080/api/health) | Public runtime endpoint | Check live app and database readiness. |

Mailpit captures verification and reset messages when `SPILL_MAILPIT=1`. For hosted email delivery, Spill uses Resend when `RESEND_API_KEY` and `SPILL_EMAIL_FROM` are configured. Moderation warnings and status updates use the app's activity and issue history. The moderation desk has no inbox or bulk email feature.

## Shared Spill pages

Moderator and keyholder accounts can use the regular signed-in pages.

| Page | Purpose |
| --- | --- |
| [Feed](http://127.0.0.1:8080/feed) | Browse and publish posts, and interact with polls. |
| `/post/[id]` | Open an individual thread and its replies. |
| [Explore](http://127.0.0.1:8080/explore) | Search posts and browse topics. |
| [Activity](http://127.0.0.1:8080/activity) | View account notifications and activity. |
| [Saved](http://127.0.0.1:8080/saved) | View bookmarked posts. |
| [Campus issues](http://127.0.0.1:8080/issues) | Submit an issue privately, see your own submissions, and read the published campus report. |
| [Profile](http://127.0.0.1:8080/profile) | View your profile and account activity. |
| [Settings](http://127.0.0.1:8080/settings) | Manage account and notification preferences, and open the relevant desk. |

Public pages include the [home page](http://127.0.0.1:8080/), [log in](http://127.0.0.1:8080/login), [Community rules](http://127.0.0.1:8080/community-rules), [Privacy](http://127.0.0.1:8080/privacy), and [Terms](http://127.0.0.1:8080/terms).
