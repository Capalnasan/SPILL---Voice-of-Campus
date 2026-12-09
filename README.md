# Spill

Spill is a pseudonymous campus conversation app. The web app supports a browser-local demo and a shared-data mode backed by PostgreSQL.

## Run the demo

Without live configuration, the Next.js app uses browser-local fixtures and state.

```bash
npm install
npm run dev
```

Open `http://localhost:3000` for the public landing page or `http://localhost:3000/feed` for the product demo.

## Run locally with shared data

With Node.js 22.13 or later and Docker running, start the app from the repository root:

```bash
npm install
npm run dev:local
```

This starts PostgreSQL and Mailpit, creates `apps/web/.env.local` if it is missing, applies migrations, and starts Spill at `http://localhost:3000` and `http://127.0.0.1:3000`. View verification and password reset messages at `http://127.0.0.1:8025`. To test moderation, register and verify `moderator@spill.test`, then open `/admin` while signed in. Use separate browser profiles to test member and moderator accounts in parallel.

Shared features include posts with small photos, threaded replies, reactions, bookmarks, polls, activity, follows, settings, and reports. The [API contract](docs/api-contract.md) lists the available operations.

Members can report spills, replies, and identifiable accounts. Verified moderators can open **Moderation desk** directly from Settings, review reports, remove or restore content, and suspend or restore reported accounts. The desk retains a review history. Settings also supports muted words, notification preferences, and password-confirmed account deletion.

**Campus issues** accepts private, categorized feedback. Members see their own submissions and status updates. Moderators can review issues and see weekly or monthly counts. Sensitive submissions require the additional `SPILL_SENSITIVE_REVIEWER_EMAILS` allowlist, which defaults locally to `moderator@spill.test`. Set `SPILL_ALLOWED_EMAIL_DOMAINS` to a comma-separated list to restrict new accounts to verified email addresses from approved domains.

### Enable public posting

Install and start [Ollama](https://docs.ollama.com/windows) on the same machine as Spill. Download the models once:

```bash
ollama pull nemotron-3-nano:4b
ollama pull qwen3-vl:4b-instruct
```

Spill uses the [moderation prompt](docs/ai-moderation.md) on every new public spill, edit, or reply. Nemotron checks text-only drafts, and Qwen3-VL checks drafts with photos. Both run locally through Ollama on `127.0.0.1:11434` without an account or API billing. Drafts remain unpublished if the check is unavailable. Shared-mode tests use simulated model responses.

`npm run dev:local` starts Ollama if needed. If GPU inference stalls, set `SPILL_OLLAMA_PORT=11435` and `SPILL_OLLAMA_CPU_ONLY=1` in `apps/web/.env.local` and rerun that command to start a separate CPU-only Ollama instance for Spill.

### Browse the local database

Run `docker compose up -d adminer` and open `http://127.0.0.1:8081`. Choose **PostgreSQL**, use `postgres` as the server, `spill` as both the username and database, and `spill-local` as the password. Open a table and choose **Select data** to browse rows, or open **Database schema** to view foreign-key relationships.

## Deploy

The local moderation configuration requires Ollama on the same host as the app. A Vercel deployment needs a separate moderation configuration before it can accept public posts, edits, or replies.

- Import the repository in Vercel as a Next.js project with `apps/web` as its root directory and monorepo source files enabled.
- Provision PostgreSQL and a verified account email sender. Set `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `RESEND_API_KEY`, `SPILL_EMAIL_FROM`, and `SPILL_MODERATOR_EMAILS` in Vercel. `BETTER_AUTH_URL` must be the public HTTPS origin without a path. Run `npm run db:migrate` against the intended database before sending traffic to the deployment.
- Verify registration and email recovery, cross-account posting and reporting, and moderator access on the public URL.

## Checks

Build before running `test:e2e`. Playwright starts the built app in demo mode on port 3200, so you can keep Spill running on port 3000.

```bash
npm run typecheck
npm run lint
npm run test
npm run build
npm run test:e2e
npm run test:live
```

`npm run test:live` uses PostgreSQL and Mailpit to verify shared flows with member and moderator accounts in a disposable local database. Install Chromium with `npx playwright install chromium` before running the browser suites for the first time.

## Implemented frontend routes

- `/` — public landing page
- `/login`, `/register`, `/forgot-password`, `/reset-password` — account access and recovery
- `/feed` — interactive feed and post composer
- `/post/[id]` — threaded conversation and replies
- `/explore`, `/activity`, `/saved`, `/profile`, `/settings` — supporting product surfaces
- `/admin` — moderation queue (verified moderator access in live mode)
- `/community-rules`, `/privacy`, `/terms` — public trust pages
