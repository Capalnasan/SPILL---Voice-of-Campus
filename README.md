# Spill

Spill is a pseudonymous campus conversation app. The web app supports a browser-local demo and a shared-data mode backed by PostgreSQL or MariaDB. The [Hostico deployment guide](DEPLOYMENT.md) covers MariaDB on cPanel.

- [Architecture](docs/architecture.md) — Next.js 16 modular monolith design, data flows, and service-extraction boundaries
- [Infrastructure](infra/README.md) — Docker Compose services, container build, Nginx reverse proxy, and environment setup
- [API contract](docs/api-contract.md) — HTTP route handlers, authentication, moderation, issues, and reveal endpoints
- [Admin access](docs/admin-access.md) — admin pages, roles, test email, and database tools

## Launch the full local app

With Python, Docker Compose, and Ollama installed, run `py run_spill.py` on Windows or `python3 run_spill.py` on macOS and Linux. The launcher builds the Next.js frontend and backend, starts PostgreSQL, Mailpit, Adminer, and Nginx, applies database migrations, and checks the local Ollama models. Spill opens at `http://127.0.0.1:8080`. On Windows, the launcher starts Docker Desktop when needed.

Add `--seed` for demo accounts and sample data, `--no-browser` for terminal-only startup, or `--skip-ollama` to start without checking the moderation service. Public posting requires a working moderation service. The launcher maps PostgreSQL to `127.0.0.1:15432` by default. Set `SPILL_POSTGRES_HOST_PORT` in your shell to use a different host port.

Stop the containers with `docker compose --profile full --profile tools stop`. The database and mail are stored in Docker volumes.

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

This starts PostgreSQL and Mailpit, creates `apps/web/.env.local` if it is missing, applies migrations, and starts Spill at `http://localhost:3000` and `http://127.0.0.1:3000`. View verification and password reset messages at `http://127.0.0.1:8025`. To run a production build locally against PostgreSQL, run `npm run start:live`.

To populate sample demo accounts and data, run:

```bash
npm run db:seed
```

The seed script creates verified demo accounts (`student1@spill.test`, `student2@spill.test`, `moderator@spill.test`, `keyholder2@spill.test`, and `keyholder3@spill.test`, all with password `Spill-demo-2026!`). Use separate browser profiles to test member, moderator, and keyholder accounts in parallel.

Shared features include posts with small photos, threaded replies, reactions, bookmarks, polls, activity, follows, settings, and reports. The [API contract](docs/api-contract.md) lists the available operations.

Members can report spills, replies, and identifiable accounts. Verified moderators can open **Moderation desk** directly from Settings, review reports, remove or restore content, and suspend or restore reported accounts. The desk retains a review history. Anonymous spill reports also support a **three-key identity reveal** workflow (`SPILL_REVEAL_APPROVER_EMAILS`) requiring three independent keyholder approvals with an immutable audit log. `SPILL_REVEAL_APPROVER_EMAILS` works standalone (granting reveal-only access to `/admin` without full moderation privileges) or alongside `SPILL_MODERATOR_EMAILS`; viewing an unlocked identity requires an explicit audited action. Settings also supports muted words, notification preferences, and password-confirmed account deletion (which clears profile and public content while retaining sealed evidence for posts or replies with active reports or identity reveal holds).

**Campus issues** accepts private, categorized feedback. Members see their own submissions and status updates. Moderators can review issues and export structured weekly (Quality Committee) and monthly (Administrative Bureau) Markdown reports with category trends, frequent problems, emerging concerns, and non-sensitive anonymous examples. Sensitive submissions require the additional `SPILL_SENSITIVE_REVIEWER_EMAILS` allowlist, which defaults locally to `moderator@spill.test`. Set `SPILL_ALLOWED_EMAIL_DOMAINS` to a comma-separated list to restrict new accounts to verified email addresses from approved domains.

### Enable public posting

Install and start [Ollama](https://docs.ollama.com/windows) on the same machine as Spill. Download the models once:

```bash
ollama pull nemotron-3-nano:4b
ollama pull qwen3-vl:4b-instruct
```

Spill uses the [moderation prompt](docs/ai-moderation.md) on every new public spill, edit, or reply. Nemotron checks text-only drafts, and Qwen3-VL checks drafts with photos. Both run locally through Ollama on `127.0.0.1:11434` without an account or API billing. Drafts remain unpublished if the check is unavailable. Shared-mode tests use simulated model responses.

`npm run dev:local` starts Ollama if needed. If GPU inference stalls, set `SPILL_OLLAMA_PORT=11435` and `SPILL_OLLAMA_CPU_ONLY=1` in `apps/web/.env.local` and rerun that command to start a separate CPU-only Ollama instance for Spill.

### Browse the local database

Run `docker compose --profile tools up -d adminer` and open `http://127.0.0.1:8081`. Choose **PostgreSQL**, use `postgres` as the server, `spill` as both the username and database, and `spill-local` as the password. Open a table and choose **Select data** to browse rows, or open **Database schema** to view foreign-key relationships.

### Run the containerized full stack

To run the production Next.js `web` container behind the Nginx reverse proxy together with PostgreSQL and Mailpit:

```bash
docker compose --profile full up -d --build
```

This builds the app image using `web.Dockerfile` and exposes Spill at `http://127.0.0.1:8080` through the Nginx proxy configured in `infra/nginx/spill.conf`. The full profile uses this address for authentication. Set `SPILL_COMPOSE_AUTH_URL` in the shell before running Compose directly with a different public origin. See [Infrastructure](infra/README.md) for service details and host Ollama integration.

## Deploy

The local moderation configuration requires Ollama on the same host as the app. A Vercel deployment needs a separate moderation configuration before it can accept public posts, edits, or replies.

- Import the repository in Vercel as a Next.js project with `apps/web` as its root directory and monorepo source files enabled.
- Provision PostgreSQL and a verified account email sender. Set `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `RESEND_API_KEY`, `SPILL_EMAIL_FROM`, and `SPILL_MODERATOR_EMAILS` in Vercel. `BETTER_AUTH_URL` must be the public HTTPS origin without a path. Run `npm run db:migrate` against the intended database before sending traffic to the deployment.
- Verify registration and email recovery, cross-account posting and reporting, and moderator access on the public URL.

### Deploy on a laptop behind Hostico / HTTPS reverse proxy

To self-host Spill on a local machine with Ollama behind an HTTPS reverse proxy (Hostico, Nginx, or Caddy):

- Set `BETTER_AUTH_URL=https://your-domain` (the public HTTPS origin without a trailing path) in `apps/web/.env.local`.
- Keep local Ollama running on `127.0.0.1:11434`.
- Disable Mailpit and configure hosted email delivery: set `SPILL_MAILPIT=0`, `RESEND_API_KEY`, and `SPILL_EMAIL_FROM`.
- Configure the reverse proxy to forward `X-Forwarded-Proto: https` and `X-Real-IP` (see `infra/nginx/spill.conf` for the included Nginx reverse-proxy configuration, and optionally set `SPILL_IP_HEADER=x-real-ip` and `SPILL_TRUSTED_PROXIES=127.0.0.1`).
- Start the production server with `npm run start:live` (or `npm run build && npm run start`).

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

`npm run test:live` uses Mailpit and a disposable local database to verify shared flows with member and moderator accounts. Set `DATABASE_URL` to a loopback `mysql://` connection to exercise MariaDB 11.4. The test account needs permission to create a disposable database. Install Chromium with `npx playwright install chromium` before running the browser suites for the first time.

## Implemented routes

- `/` — public landing page
- `/login`, `/register`, `/forgot-password`, `/reset-password` — account access and recovery
- `/feed` — interactive feed and post composer
- `/post/[id]` — threaded conversation and replies
- `/explore`, `/activity`, `/saved`, `/issues`, `/profile`, `/settings` — supporting product surfaces
- `/admin` — moderation desk and three-key reveal workflow (verified moderator or keyholder access in live mode)
- `/community-rules`, `/privacy`, `/terms` — public trust pages
- `/api/health` — runtime readiness check (demo mode status or live database connectivity)
