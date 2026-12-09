# Spill — Project Progress Report

**Project:** Spill — Voice of Campus

**Stage:** Full-stack local & self-hosted web MVP (final lab & grading ready)

**Updated:** December 9, 2026

> **Companion docs:** [README.md](README.md) · [docs/architecture.md](docs/architecture.md) · [docs/api-contract.md](docs/api-contract.md) · [infra/README.md](infra/README.md)

## 1. Project overview

Spill is a pseudonymous campus community and institutional feedback platform designed to help students share honest thoughts, ask questions, report campus issues privately, and surface structured patterns for university decision-makers.

The application runs in two modes from a single Next.js 16 codebase:
- **Browser-local demo mode (`SPILL_MODE=demo` / default without live env):** zero-config prototype persisted in `localStorage` for offline demos and UI regression testing.
- **Shared live mode (`SPILL_MODE=live`):** PostgreSQL 17, Better Auth email/password sessions, local dual-model Ollama AI pre-publication review, `sharp` WebP media sanitization, moderation desk with decoupled three-key identity reveal, and private Campus Issues with committee reporting.

## 2. What has been completed

### Community & product experience

- Responsive public landing page introducing Spill's campus communication loop.
- Authentication flows (`/login`, `/register`, `/forgot-password`, `/reset-password`) with Better Auth, Mailpit (local) / Resend (HTTPS) verification and recovery, and optional `SPILL_ALLOWED_EMAIL_DOMAINS` campus email restriction with registration domain hint.
- Main feed (`/feed`) with **For you** (demo), **Fresh**, and **Following** views plus server-side search and cursor pagination (`25` items/page).
- Full post composer and quick composer synchronized with **Anonymous by default**:
  - anonymous or public posting;
  - combined still photo attachment (client + server `sharp` WebP transcode up to 512 KiB / 10 MP, EXIF stripped), 2–4 option polls (duplicate-checked, server-enforced 1 vote/user), and optional content notes;
  - pre-publication AI review feedback supporting `publish`, `rewrite` (author-approved), `block`, and `private_review` routing to `/issues` with urgent safety guidance.
- Dedicated conversation pages (`/post/[id]`) with nested replies (depth clamped to 3), sorting (`relevant` / `newest`), reply likes, reply targeting, and deletion preserving child replies.
- `/explore` with AI-assigned post categorization, live topic filter pills, and `?topic=` / `?category=` deep linking, plus live `"Happening now"` topics in the desktop right rail.
- `/activity`, `/saved`, `/profile` (public Spills/Replies/Media tabs excluding anonymous posts), `/settings` (anonymous default, reaction/reply notification toggles, reversible mute/block accounts, up to 30 muted words, and password-confirmed account deletion), and `/community-rules`, `/privacy`, `/terms`.
- Responsive desktop (`>=1180px`), tablet (`760–1179px`), and mobile (`<=759px`, including header links for `Saved` and `Campus issues`, 5-slot bottom nav, and PWA manifest) layouts with persisted light/dark theme.

### Moderation, three-key reveal & safety

- Reporting for spills, replies, and identifiable accounts (`Targeted harassment`, `Personal information`, `Spam`, `Other`) with duplicate-open-report prevention, dynamic severity, and grouped target counts.
- Moderator desk (`/admin`) with open queue, review history, search, cursor pagination, remove/dismiss/suspend/restore actions, and immutable moderation event log (`spill_moderation_event`).
- **Decoupled three-key identity reveal** (`SPILL_REVEAL_APPROVER_EMAILS`): standalone keyholders can review reported anonymous spills without gaining moderator/issue privileges; requires 3 independent approvals, supports optional student-association certificate references (`certificateRef`), enforces rejection rationales (`10–300` chars) and self-conflict checks, allows re-requesting after rejection via partial unique indexing, and logs explicit `'viewed'` events on `POST /api/reveal { action: "view" }`.
- **Sealed evidence hold on account deletion**: `deleteAccount` revokes sessions and removes public content while sealing identity and held content (`spill_sealed_identity`) whenever an open report or active/approved reveal request exists.

### Private Campus Issues & institutional reporting

- Private `/issues` intake across 6 categories (`Teaching quality`, `Exams and grading`, `Administration`, `Infrastructure`, `Safety`, `Communication`) with `sensitive` isolation (`SPILL_SENSITIVE_REVIEWER_EMAILS`).
- Full reporter-visible status & note timeline (`spill_campus_issue_update`).
- Structured **Weekly (Quality Committee)** and **Monthly (Administrative Bureau)** Markdown reports with period-to-date delta comparisons, average first-response hours, public feed topic breakdown, frequent problems, emerging concerns, 4-week trends, and non-sensitive anonymous examples—plus a read-only **Published campus report** view (`?communityReport=week|month`) for signed-in members.

### Security, observability & deployment infrastructure

- HTTP security headers in `apps/web/next.config.ts` (CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, plus HTTPS/proxy-aware HSTS).
- Same-origin CSRF checks on all mutations and atomic PostgreSQL-backed hourly rate limits (`spill_write_limit`) across all 26 community, issue, and reveal write actions.
- Readiness endpoint (`GET /api/health`), multi-stage production Dockerfile (`infra/docker/web.Dockerfile`), Nginx reverse-proxy template (`infra/nginx/spill.conf`), Docker Compose `full` and `tools` profiles (`docker-compose.yml`), and idempotent live database seed script (`npm run db:seed`).

## 3. Technical implementation

### Current stack

- **Next.js 16.5** (App Router, Turbopack, Route Handlers) & **React 19.3**
- **TypeScript 5.9** (strict mode) & **CSS Modules** with shared light/dark design tokens
- **Better Auth 1.7** + **PostgreSQL 17** (`pg` pool)
- **Ollama** local inference (`nemotron-3-nano:4b` text, `qwen3-vl:4b-instruct` vision) + **sharp** image sanitization
- **Mailpit** (local) / **Resend** (HTTPS) email delivery
- **Vitest 5** + React Testing Library & **Playwright 1.63**
- **Docker** + **Nginx 1.27** reverse-proxy configuration

### Repository structure

```text
apps/web/        Next.js 16 modular monolith (UI, API routes, server domain modules, DB scripts, unit & E2E tests)
docs/            Architecture (C4/Sequence/ER/ADRs), API contract, AI moderation prompt, product, reporting, security & design system
infra/           Multi-stage web Dockerfile, Nginx / Hostico reverse-proxy config, infrastructure guide
presentations/   64-slide presentation decks (October prototype snapshot), outline, presenter notes & sources
.github/         GitHub Actions CI workflow (checks.yml)
docker-compose.yml / .env.example / package.json
```

## 4. Quality and verification (verified December 9, 2026)

- **ESLint (`npm run lint`):** 0 errors, 0 warnings (`--max-warnings=0`).
- **TypeScript (`npm run typecheck`):** 0 errors.
- **Unit & component tests (`npm test`):** **22 passing tests across 4 files** (`local-feed.test.ts`, `theme-toggle.test.tsx`, `phase-one.test.tsx`, `spill-extensions.test.tsx`), 0 React `act(...)` warnings.
- **Production build (`npm run build`):** Next.js 16.5 builds all 25 static/dynamic routes cleanly.
- **End-to-end browser tests (`npm run test:e2e`):** **24 passing Playwright tests** across Desktop Chrome and Mobile Pixel 7 (`412×915`) viewports.
- **Docker Compose validation (`docker compose config --quiet`):** passes for default, `full`, and `tools` profiles.
- **Live integration suite (`npm run test:live`):** tests signup, Mailpit email verification, mock-Ollama moderation (`422` / `503` / category persistence), media upload, moderation remove/restore, standalone 3-key reveal + `'viewed'` audit, sealed evidence hold on `deleteAccount`, `/api/health`, Campus Issues, committee/community reports, and rate limits against a disposable PostgreSQL database (requires running Docker Postgres + Mailpit).

## 5. Suggested lab presentation demo

1. Start Docker (`docker compose up -d --wait postgres mailpit`), migrate & seed (`npm run db:migrate`, `npm run db:seed`), and launch (`npm run start:live`).
2. Show the landing page and sign in as `student1@spill.test` (`@quietcomet`, password `Spill-demo-2026!`).
3. Browse the feed, Explore AI topic filters, and open Composer to demonstrate combined anonymous posting, poll/content note/photo support, and local Ollama pre-publication moderation (`publish` / `rewrite` / `block` / `private_review`).
4. Submit a private Campus Issue on `/issues` and view the **Published campus report**.
5. Switch to `moderator@spill.test` on `/admin` and `/issues?desk=1`: review a report, update an issue status (visible on the student's timeline), and export the Weekly (Quality Committee) / Monthly (Administrative Bureau) Markdown report.
6. Demonstrate the **three-key identity reveal** workflow across `moderator@spill.test`, `keyholder2@spill.test`, and `keyholder3@spill.test` (standalone keyholder), showing certificate reference input, 3/3 approval progression, explicit audited `"View revealed identity"`, and immutable audit log.
7. Highlight `/api/health`, [docs/architecture.md](docs/architecture.md), and [infra/nginx/spill.conf](infra/nginx/spill.conf) for Hostico HTTPS self-hosting.

## 6. Current project boundary

### Production-backed in the current MVP
- Better Auth sessions, verification, recovery, domain allowlist, and role separation;
- PostgreSQL persistence, migrations, demo seeding, and atomic hourly rate limits;
- Server-side photo validation/WebP transcoding and authenticated media serving;
- Local Ollama pre-publication moderation and post categorization;
- Moderation desk, three-key reveal audit, sealed evidence retention, Campus Issues, and committee/community Markdown reports;
- HTTP security headers (CSP, HSTS on HTTPS, X-Frame-Options, Referrer-Policy) and Docker + Nginx reverse-proxy packaging.

### Institutional & post-MVP scope
- University identity-provider integration (UPT SAML 2.0 / OIDC SSO) and live enrollment sync;
- Formal university committee, Administrative Bureau, and student-association certificate governance;
- Cryptographic threshold key splitting (current 3-key mechanism is a role-separated 3-approval authorization & audit workflow);
- External S3/MinIO object storage, Redis caching/rate limiting, and native mobile apps (`apps/mobile`);
- Hosted/cloud AI moderation provider (for serverless hosts like Vercel where local Ollama is absent);
- Empirical 8–12 week campus pilot evaluation, production uptime monitoring, and verified backup/restore drills.
