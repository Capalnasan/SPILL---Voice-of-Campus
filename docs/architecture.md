# Spill — Software Architecture Document

**Spill (Voice of Campus)** is a pseudonymous university community, moderated public feed, private campus issue tracker, and institutional reporting platform built for Politehnica University of Timișoara (UPT). This document captures the implemented runtime architecture, container topology, internal module decomposition, core security and moderation workflows, relational schema, Architecture Decision Records (ADRs), and future service extraction boundaries.

---

## 1. System Overview & Architectural Style

Spill is implemented as a **Modular Monolith with a Backend-for-Frontend (BFF)** inside `apps/web` (Next.js 16.5 + React 19.3 + TypeScript), backed by isolated local or self-hosted sidecar services. All browser interactions flow through a single origin, while domain boundaries (`auth`, `community`, `moderation`, `reveal`, `issue-reports`, `publication-review`, `post-image`, `rate-limit`) are strictly separated on the server under `apps/web/src/server/`.

### Implemented Runtime Components vs. Deployment & Future Targets

| Layer | Implemented Local / Self-Hosted Architecture | Planned Deployment / Future Service Extractions |
| --- | --- | --- |
| **Web & API BFF** | `apps/web` (`next dev` / `next start` on `:3000`) and containerized image (`infra/docker/web.Dockerfile`, Compose `full` profile); serves SSR React pages and same-origin Route Handlers (`/api/*`). Also supports a browser-local demo mode when `SPILL_MODE !== "live"`. | Multi-replica horizontal scaling behind managed load balancer or service split. |
| **Reverse Proxy & TLS** | Direct `http://localhost:3000` / `http://127.0.0.1:3000` in local dev, containerized Nginx (`infra/nginx/spill.conf` on `:8080`, Compose `full` profile), and Hostico HTTPS template in `infra/nginx/spill.conf` + proxy-aware headers (`SPILL_IP_HEADER`, `SPILL_TRUSTED_PROXIES`, `x-forwarded-proto`). | Automated ACME/Certbot TLS renewal and WAF edge rate limiting in institutional deployment. |
| **Relational Database** | PostgreSQL 17 (`postgres:17-alpine` in `docker-compose.yml`, host port `127.0.0.1:55432` mapped to `:5432`), accessed via pooled parameterized `pg` queries (`apps/web/src/server/db.ts`). | Managed PostgreSQL with read replicas for analytics/committee reporting; eventual schema split for Governance/Reporting service. |
| **AI Moderation Inference** | Local Ollama server (`127.0.0.1` / `localhost` / `host.docker.internal` via `SPILL_OLLAMA_HOST` and `SPILL_OLLAMA_PORT` (default `11434`), `OLLAMA_NO_CLOUD=1`) running `nemotron-3-nano:4b` (text) and `qwen3-vl:4b-instruct` (vision) via `apps/web/src/server/publication-review.ts`. | Dedicated internal **AI Gateway** microservice (`host.docker.internal:11434` or GPU node) with queued backpressure and model telemetry. |
| **Media Pipeline** | `sharp` WebP transcoding & EXIF stripping (`apps/web/src/server/post-image.ts`) stored in PostgreSQL `spill_post_image.bytes` (`bytea`, max 768 KiB) and served through `/api/media/[postId]`. | S3 / MinIO object storage behind `/api/media/[postId]` or signed short-lived URLs, keeping the URL contract unchanged. |
| **Email Delivery** | Mailpit (`axllent/mailpit:v1.27.4` on `127.0.0.1:8025`) when `SPILL_MAILPIT=1` on local HTTP; Resend HTTPS API (`https://api.resend.com/emails`) when `RESEND_API_KEY` + `SPILL_EMAIL_FROM` are configured. | Dedicated transactional notification worker or institutional SMTP relay. |
| **Identity Provider** | Better Auth (`better-auth` `^1.7.29`) email/password verification, domain allowlist (`SPILL_ALLOWED_EMAIL_DOMAINS`), and DB-backed sessions. | UPT institutional SAML 2.0 / OIDC Single Sign-On integrated into `apps/web/src/server/auth.ts`. |

---

## 2. C4 Level 1 — System Context Diagram

The system context separates everyday campus discourse from privileged moderation, sensitive-issue escalation, three-key identity reveal governance, and institutional committee reporting.

```mermaid
flowchart TD
    Member["Campus Members (UPT Students & Staff)"]
    Moderator["Moderators (Content, Accounts & Standard Issues)"]
    SensitiveReviewer["Sensitive Issue Reviewers (Restricted Escalations)"]
    Keyholders["Three Independent Reveal Keyholders (3-of-N Governance)"]
    Committees["Quality Committee & Administrative Bureau"]

    Spill["Spill Platform (Next.js 16 Modular Monolith / BFF)"]

    Proxy["Hostico / Nginx HTTPS Reverse Proxy (TLS & IP Forwarding)"]
    Ollama["Local Ollama Inference (nemotron-3-nano:4b & qwen3-vl:4b-instruct)"]
    Postgres["PostgreSQL 17 (Relational Data, Bytea Media & Audit Logs)"]
    Email["Mailpit Local / Resend HTTPS (Account Verification & Reset)"]

    Member -->|"Posts, polls, replies, reactions & private issues (HTTPS)"| Proxy
    Moderator -->|"Report queue, content actions & issue triage (HTTPS)"| Proxy
    SensitiveReviewer -->|"Sensitive issue review & committee reports (HTTPS)"| Proxy
    Keyholders -->|"3-key reveal request, approve/reject & audited view (HTTPS)"| Proxy
    Committees -->|"Receives weekly & monthly Markdown reports (Offline Export)"| Moderator

    Proxy -->|"Forwards same-origin HTTP requests & x-forwarded-* headers"| Spill
    Spill -->|"Pre-publication text/vision checks (Zero PII, localhost)"| Ollama
    Spill -->|"Parameterized SQL queries, transactions & locks"| Postgres
    Spill -->|"Verification & password reset emails (Async after())"| Email
```

---

## 3. C4 Level 2 — Container & Runtime Topology Diagram

In production/self-hosted deployments, the browser communicates exclusively with the HTTPS reverse proxy, which routes traffic to the Next.js 16 BFF container (`apps/web`). PostgreSQL, Ollama, and email providers sit on private loopback or Docker bridge networks and are never exposed directly to end users.

```mermaid
flowchart LR
    Browser["Browser Client (React 19 SPA / RSC)"]

    subgraph Edge["Edge / Ingress Trust Boundary"]
        Proxy["Hostico / Nginx Proxy (:8080 / :443, infra/nginx/spill.conf)"]
    end

    subgraph AppHost["Application Container / Host Runtime"]
        Web["Next.js 16 BFF (apps/web, :3000, infra/docker/web.Dockerfile)"]
    end

    subgraph DataAndSidecars["Private Data & Sidecar Services"]
        PG["PostgreSQL 17 (:55432 host / :5432 compose)"]
        Ollama["Ollama Sidecar (:11434 via 127.0.0.1 or host.docker.internal)"]
        Mailpit["Mailpit Dev SMTP/API (127.0.0.1:8025)"]
        Adminer["Adminer Dev Tool (127.0.0.1:8081 -> :8080, profile: tools)"]
    end

    subgraph External["External SaaS (Production Only)"]
        Resend["Resend Email API (api.resend.com:443)"]
    end

    Browser -->|"HTTPS :443 (or HTTP :8080 local proxy)"| Proxy
    Proxy -->|"HTTP :3000 + x-real-ip / x-forwarded-proto"| Web
    Web -->|"TCP PostgreSQL wire (:55432 / :5432)"| PG
    Web -->|"HTTP POST /api/chat (:11434, 150s timeout)"| Ollama
    Web -->|"HTTP POST /api/v1/send (127.0.0.1:8025, SPILL_MAILPIT=1)"| Mailpit
    Web -->|"HTTPS POST /emails (Bearer RESEND_API_KEY)"| Resend
    Adminer -.->|"PostgreSQL :5432 (dev tools profile only)"| PG
```

### Port & Trust-Boundary Matrix

| Service / Container | Host / Compose Port | Network Binding & Reachability | Protocol & Transport | Trust Boundary & Security Control |
| --- | --- | --- | --- | --- |
| **Hostico / Nginx Reverse Proxy** | `:443` (HTTPS), `:80` / `127.0.0.1:8080` | Public ingress / Compose `full` profile (`infra/nginx/spill.conf`) | TLS 1.2/1.3 -> HTTP/1.1 | Terminates TLS; sets `x-real-ip` and `x-forwarded-proto`; trusted via `SPILL_IP_HEADER` & `SPILL_TRUSTED_PROXIES`. |
| **Next.js 16 BFF (`apps/web`)** | `:3000` (`3199` in `test-live.mjs`) | Loopback (`127.0.0.1`) or Docker internal network | HTTP | Enforces Origin/CSRF checks (`isSpillRequestOrigin`), Better Auth session validation, RBAC, rate limits, and CSP/HSTS headers. |
| **PostgreSQL 17 (`postgres`)** | `127.0.0.1:55432` -> `:5432` | Loopback / Compose private network | TCP (PG wire) | Parameterized `pg` Pool (`max: 10` local, `4` serverless); row-level locking (`FOR UPDATE`) on moderation & reveal transitions. |
| **Ollama Sidecar** | `127.0.0.1:11434` (`SPILL_OLLAMA_PORT`) | Loopback / `host.docker.internal` (`OLLAMA_NO_CLOUD=1`) | HTTP JSON (`/api/chat`) | Untrusted content isolated from user PII/session; `redirect: "error"`; fail-closed `503` on error or schema mismatch. |
| **Mailpit (`mailpit`)** | `127.0.0.1:8025` | Loopback only (`docker-compose.yml`) | HTTP (`/api/v1/send`) | Blocked automatically in `auth.ts` if `VERCEL_ENV` is set or `BETTER_AUTH_URL` is not local HTTP. |
| **Resend API** | `:443` | Outbound HTTPS from `apps/web` | HTTPS JSON | Bearer token (`RESEND_API_KEY`) sent asynchronously inside Next.js `after()` hook with 8s timeout. |
| **Adminer (`adminer`)** | `127.0.0.1:8081` -> `:8080` | Loopback only, opt-in `--profile tools` | HTTP | Disabled by default; never deployed in production. |

---

## 4. C4 Level 3 — Internal Module Decomposition

Inside `apps/web`, client UI, state management, Route Handlers, and server domain services are cleanly layered so client components never import server database or auth primitives directly.

```mermaid
flowchart TD
    subgraph ClientLayer["UI & Client State (Browser)"]
        Pages["App Router Pages: (app)/*, (auth)/*, (marketing), admin"]
        Features["Feature Views: feed, issues, admin, post, profile, explore, saved, settings, activity"]
        Provider["SpillProvider (src/providers/spill-provider.tsx)"]
        ClientLibs["Client Helpers: community-client.ts, auth-client.ts, campus-issues.ts, post-topics.ts"]
        LocalRepos["Demo Repositories: post-repository.ts, local-preferences-repository.ts, local-reports-repository.ts"]
    end

    subgraph ApiBoundary["API Boundary (src/app/api/*)"]
        AuthApi["/api/auth/[...all] (Better Auth Handler)"]
        CommunityApi["/api/community (Feed, Writes, Moderation Desk)"]
        IssuesApi["/api/issues (Private Issues & Reports)"]
        RevealApi["/api/reveal (3-Key Identity Reveal)"]
        MediaApi["/api/media/[postId] (Auth-Gated WebP Delivery)"]
        HealthApi["/api/health (Readiness Probe)"]
    end

    subgraph ServerDomain["Server Domain Modules (src/server/*)"]
        AuthMod["auth.ts (Session, Origin/CSRF, RBAC, Mailer)"]
        CommunityMod["community.ts (Feed, Replies, Filters, Topics)"]
        ModerationMod["moderation.ts (Report Queue & Actions)"]
        RevealMod["reveal.ts (3-Key Workflow & Audit)"]
        IssueReportsMod["issue-reports.ts (SQL Aggregations & Trends)"]
        PubReviewMod["publication-review.ts (Ollama Text/Vision)"]
        PostImageMod["post-image.ts (sharp WebP Sanitizer)"]
        RateLimitMod["rate-limit.ts (Atomic Hourly Quotas)"]
        DbMod["db.ts (pg Pool Singleton)"]
    end

    Pages --> Features
    Features --> Provider
    Provider --> ClientLibs
    Provider --> LocalRepos
    ClientLibs -->|"Same-origin fetch + JSON"| ApiBoundary
    Features -->|"Direct fetch (/api/issues, /api/reveal)"| ApiBoundary

    AuthApi --> AuthMod
    CommunityApi --> AuthMod
    CommunityApi --> CommunityMod
    CommunityApi --> ModerationMod
    CommunityApi --> PubReviewMod
    CommunityApi --> PostImageMod
    CommunityApi --> RateLimitMod
    CommunityApi --> DbMod

    IssuesApi --> AuthMod
    IssuesApi --> IssueReportsMod
    IssuesApi --> RateLimitMod
    IssuesApi --> DbMod

    RevealApi --> AuthMod
    RevealApi --> RevealMod
    RevealApi --> RateLimitMod

    MediaApi --> AuthMod
    MediaApi --> DbMod

    HealthApi --> AuthMod
    HealthApi --> DbMod

    ModerationMod --> RevealMod
    ModerationMod --> CommunityMod
    AuthMod --> DbMod
    CommunityMod --> DbMod
    ModerationMod --> DbMod
    RevealMod --> DbMod
    IssueReportsMod --> DbMod
    RateLimitMod --> DbMod
```

### Module Responsibility Table

| Layer | File / Path | Responsibility |
| --- | --- | --- |
| **App Router Pages** | `src/app/(app)/*`, `src/app/(auth)/*`, `src/app/admin/page.tsx` | Route layouts, server-side session/RBAC gates (`/admin` calls `canAccessModerationDesk`), and feature entry points. |
| **Feature Views** | `src/features/{feed,issues,admin,post,profile,explore,saved,settings,activity}/*` | Domain UI components, Markdown report export (`issues-view.tsx`), moderation & three-key reveal workflows (`moderation-view.tsx`). |
| **Client Provider & Repos** | `src/providers/spill-provider.tsx`, `src/repositories/*`, `src/lib/*` | Unified client state supporting live API mode (`changeCommunity`) and browser-local demo mode (`localPostRepository`, `localReportsRepository`). |
| **API Route Handlers** | `src/app/api/{auth/[...all],community,issues,reveal,media/[postId],health}/route.ts` | Request parsing, body size enforcement (`requestLimit` / `MAX_BODY_BYTES`), Origin checks, HTTP status mapping, and `Cache-Control: no-store`. |
| **Auth & RBAC** | `src/server/auth.ts` | Better Auth configuration, `getSpillSession()` (blocks suspended/deleted accounts), `isSpillRequestOrigin()`, `canModerate()`, `canReviewSensitiveIssues()`, `canApproveReveal()`, `canAccessModerationDesk()`, async `sendAccountEmail()`. |
| **Feed & Queries** | `src/server/community.ts` | `loadCommunity()` executes 7 parallel queries for cursor-paginated posts, replies, preferences, filters, notifications, muted words, and live `topics` counts while masking anonymous authors. |
| **Moderation** | `src/server/moderation.ts` | `listModeration()` (joins reveal state for keyholders, restricts standalone keyholders to anonymous spills) and `reviewReport()` (transactional `remove`/`dismiss`/`suspend`/`restore` + audit log). |
| **Identity Reveal** | `src/server/reveal.ts` | `listRevealForReports()`, `requestIdentityReveal()`, `decideIdentityReveal()`, `viewRevealedIdentity()` enforcing conflict-of-interest checks, 3-approval quorum, `spill_sealed_identity` fallback, and audit logging. |
| **Issue Reporting** | `src/server/issue-reports.ts` | `buildCampusIssueReport(period, sensitiveAccess)` computes period-over-period category deltas, 4-week `generate_series` trends, non-sensitive excerpts/notes, average first-response hours, and public feed topic counts. |
| **Pre-Pub AI Review** | `src/server/publication-review.ts` | `reviewPublication()` loads `docs/ai-moderation.md` system prompt, dispatches text (`nemotron-3-nano:4b`) or PNG-normalized vision (`qwen3-vl:4b-instruct`) payloads to Ollama with strict JSON schema validation. |
| **Image Sanitizer** | `src/server/post-image.ts` | `processPostImage()` validates data URLs (`png`, `jpeg`, `webp`), limits input to 512 KiB and 10 MP, rejects animated frames (`pages > 1`), auto-orients, resizes (`1600x1600`), and re-encodes to stripped WebP (`<= 768 KiB`). |
| **Rate Limiter & DB** | `src/server/rate-limit.ts`, `src/server/db.ts` | `enforceHourlyLimit()` performs atomic `INSERT ... ON CONFLICT DO UPDATE` sliding-hour counters in `spill_write_limit`; `getDatabase()` manages the `pg.Pool` singleton. |

---

## 5. Core Workflows

### Flow 1: Pre-Publication AI Moderation & Sanitized Media Pipeline

Every `createPost`, `editPost`, and `reply` write passes through CSRF origin checks, session verification, atomic rate limiting, `sharp` image sanitization (if attached), and fail-closed Ollama classification before touching `spill_post` or `spill_reply`.

```mermaid
sequenceDiagram
    actor Member as Campus Member
    participant API as POST /api/community
    participant Auth as auth.ts & rate-limit.ts
    participant Img as post-image.ts (sharp)
    participant AI as publication-review.ts (Ollama)
    participant DB as PostgreSQL 17

    Member->>API: POST /api/community (action="createPost", content, anonymous, image?)
    API->>Auth: isLiveMode() & isSpillRequestOrigin(request)
    alt Origin mismatch or non-JSON or > requestLimit
        API-->>Member: 403 FORBIDDEN / 415 INVALID_INPUT / 413 TOO_LARGE
    end
    API->>Auth: getSpillSession(headers) + restrictedAccount check
    Auth-->>API: Valid session (viewerId)
    API->>Auth: enforceHourlyLimit(viewerId, "createPost", 20)
    Auth->>DB: UPSERT spill_write_limit (1h sliding window)
    alt attempts > 20
        API-->>Member: 429 RATE_LIMITED
    end

    opt image provided
        API->>Img: processPostImage(body.image)
        Note over Img: Decode base64 <= 512 KiB, limitInputPixels 10M, reject multi-frame, rotate, resize 1600x1600, WebP q=80 <= 768 KiB (strips EXIF)
        alt Invalid image
            API-->>Member: 400 INVALID_IMAGE
        end
    end

    API->>AI: reviewPublication({ surface: "public_post", content, pollOptions, image })
    AI->>AI: Load prompt from docs/ai-moderation.md
    alt image present
        AI->>AI: Convert WebP buffer -> PNG base64 for vision model
    end
    AI->>AI: POST 127.0.0.1:11434/api/chat (nemotron-3-nano:4b or qwen3-vl:4b-instruct, strict JSON schema, temperature 0)
    alt Timeout / HTTP != 200 / invalid JSON schema
        AI-->>API: null (fail-closed)
        API-->>Member: 503 MODERATION_UNAVAILABLE (draft preserved)
    else decision in ["rewrite", "block", "private_review"]
        AI-->>API: PublicationReview (decision, message, suggested_rewrite, urgency, category)
        API-->>Member: 422 PUBLICATION_REVIEW
    else decision == "publish"
        AI-->>API: { decision: "publish", category }
        API->>DB: CTE INSERT INTO spill_post (..., category) + INSERT INTO spill_post_image (bytes)
        DB-->>API: Committed
        API-->>Member: 204 No Content
    end
```

---

### Flow 2: Three-Key Identity Reveal & Sealed Evidence Hold

Identity reveals decouple day-to-day moderation from unmasking anonymous authors. Exactly three independent keyholders (`SPILL_REVEAL_APPROVER_EMAILS`) must approve a request, and even if the author calls `deleteAccount` while under an active report or reveal request, `spill_sealed_identity` preserves the original handle and email for authorized recovery.

```mermaid
sequenceDiagram
    actor KH1 as Keyholder 1
    actor KH2 as Keyholder 2
    actor KH3 as Keyholder 3
    actor Author as Abusive Author
    participant CommAPI as POST /api/community
    participant RevAPI as POST /api/reveal
    participant RevMod as reveal.ts
    participant DB as PostgreSQL 17

    KH1->>RevAPI: POST /api/reveal (action="request", reportId, reason, certificateRef?)
    RevAPI->>RevMod: requestIdentityReveal(reportId, KH1, reason, certificateRef)
    RevMod->>DB: BEGIN + SELECT spill_report JOIN spill_post WHERE anonymous=true FOR UPDATE OF r
    alt Author == KH1
        RevMod-->>KH1: 403 CONFLICT_OF_INTEREST
    else Valid anonymous spill report
        RevMod->>DB: INSERT spill_identity_reveal_request (status='pending')
        RevMod->>DB: INSERT spill_identity_reveal_approval (KH1, 'approve') [1/3]
        RevMod->>DB: INSERT spill_identity_reveal_audit ('requested', 'approved') + COMMIT
        RevAPI-->>KH1: 204 No Content
    end

    opt Author attempts account deletion during active report or reveal
        Author->>CommAPI: POST /api/community (action="deleteAccount", password)
        CommAPI->>DB: BEGIN + snapshot handle & email into spill_sealed_identity
        CommAPI->>DB: Keep held spill_post/spill_post_image content; scrub "user" row to deleted-<id>
        CommAPI-->>Author: 204 No Content (sessions revoked)
    end

    KH2->>RevAPI: POST /api/reveal (action="decide", requestId, decision="approve")
    RevAPI->>RevMod: decideIdentityReveal(requestId, KH2, "approve", note)
    RevMod->>DB: INSERT approval (KH2) [2/3] + INSERT audit ('approved') + COMMIT
    RevAPI-->>KH2: 204 No Content

    KH3->>RevAPI: POST /api/reveal (action="decide", requestId, decision="approve")
    RevAPI->>RevMod: decideIdentityReveal(requestId, KH3, "approve", note)
    RevMod->>DB: INSERT approval (KH3) [3/3] + INSERT audit ('approved')
    RevMod->>DB: Count >= 3 -> UPDATE spill_identity_reveal_request SET status='approved', resolved_at=now()
    RevMod->>DB: INSERT spill_identity_reveal_audit ('revealed') + COMMIT
    RevAPI-->>KH3: 204 No Content

    KH1->>RevAPI: POST /api/reveal (action="view", requestId)
    RevAPI->>RevMod: viewRevealedIdentity(requestId, KH1)
    RevMod->>DB: Verify status='approved' AND approvals_count >= 3 FOR UPDATE
    RevMod->>DB: SELECT coalesce(sealed.original_handle, author.name), coalesce(sealed.original_email, author.email)
    RevMod->>DB: INSERT spill_identity_reveal_audit ('viewed') + COMMIT
    RevAPI-->>KH1: 200 OK { revealedIdentity: { handle, email } } (Cache-Control: no-store)
```

---

### Flow 3: Private Campus Issues & Institutional Committee Reporting

Private campus issues route sensitive concerns away from the public feed and restrict sensitive records (`sensitive = true`) to `SPILL_SENSITIVE_REVIEWER_EMAILS`. Reporting queries combine issue metrics with public `spill_post.category` counts for Quality Committee (weekly) and Administrative Bureau (monthly) exports, while exposing a non-sensitive `communityReport` view to students.

```mermaid
sequenceDiagram
    actor Student as Campus Member
    actor Mod as Moderator / Sensitive Reviewer
    participant API as /api/issues
    participant Rep as issue-reports.ts
    participant DB as PostgreSQL 17
    participant UI as issues-view.tsx (Markdown Export)

    Student->>API: POST /api/issues (action="submit", category, title, details, sensitive)
    API->>DB: enforceHourlyLimit("submitIssue", 10) + INSERT spill_campus_issue
    API-->>Student: 204 No Content

    Mod->>API: GET /api/issues?desk=1
    API->>API: Check canModerate() & sensitiveAccess = canReviewSensitiveIssues()
    API->>DB: SELECT spill_campus_issue WHERE ($sensitiveAccess OR NOT sensitive)
    DB-->>API: Filtered issue queue + update timelines
    API-->>Mod: 200 OK (Cache-Control: no-store)

    Mod->>API: POST /api/issues (action="review", id, status, expected, note)
    API->>DB: CTE UPDATE spill_campus_issue WHERE status=$expected AND ($sensitiveAccess OR NOT sensitive) + INSERT spill_campus_issue_update
    API-->>Mod: 204 No Content (or 409 CONFLICT on stale status)

    Mod->>API: GET /api/issues?report=week (or report=month)
    API->>Rep: buildCampusIssueReport(period, sensitiveAccess)
    par Parallel Aggregation Queries
        Rep->>DB: Category totals & period-over-period delta (spill_campus_issue)
        Rep->>DB: Non-sensitive anonymous examples (WHERE NOT sensitive)
        Rep->>DB: 4-week generate_series bucket trend (spill_campus_issue)
        Rep->>DB: Non-sensitive reviewer improvement notes (spill_campus_issue_update)
        Rep->>DB: Avg first-response hours (min update.created_at - issue.created_at)
        Rep->>DB: Public feed topic breakdown (spill_post GROUP BY category)
    end
    DB-->>Rep: Aggregated report rows
    Rep-->>API: CampusIssueReport (audience: Quality Committee / Administrative Bureau)
    API-->>UI: 200 OK JSON
    UI->>UI: formatCampusIssueReportMarkdown(report) -> .md export

    Student->>API: GET /api/issues?communityReport=week
    API->>Rep: buildCampusIssueReport("week", false)
    Note over Rep: Forces sensitiveAccess = false for student transparency
    API-->>Student: 200 OK non-sensitive CampusIssueReport
```

---

## 6. Data Architecture & Entity-Relationship Diagram

The PostgreSQL schema consists of **5 Better Auth tables** (`user`, `session`, `account`, `verification`, `rateLimit`) managed by `better-auth/db/migration` (`apps/web/scripts/migrate.mjs`) and **23 Spill domain tables** defined in `apps/web/scripts/community-schema.sql`.

```mermaid
erDiagram
    user {
        text id PK
        text name UK "lowercase pseudonym handle"
        text email UK
        boolean emailVerified
        timestamptz createdAt
    }

    session {
        text id PK
        text userId FK
        text token UK
        timestamptz expiresAt
    }

    account {
        text id PK
        text userId FK
        text providerId
        text accountId
    }

    verification {
        text id PK
        text identifier
        text value
        timestamptz expiresAt
    }

    rateLimit {
        text id PK
        text key
        integer count
        bigint lastRequest
    }

    spill_post {
        uuid id PK
        text author_id FK
        text content "1..500 chars"
        boolean anonymous
        text content_note "max 100 chars"
        text_array poll_options "2..4 options"
        text category "AI-assigned topic"
        uuid removed_by_report
        timestamptz created_at
        timestamptz deleted_at
    }

    spill_post_image {
        uuid post_id PK
        bytea bytes "WebP 1..786432 bytes"
    }

    spill_reply {
        uuid id PK
        uuid post_id FK
        text author_id FK
        uuid parent_id FK
        text content "1..280 chars"
        uuid removed_by_report
        timestamptz created_at
        timestamptz deleted_at
    }

    spill_post_reaction {
        text user_id PK
        uuid post_id PK
    }

    spill_reply_reaction {
        text user_id PK
        uuid reply_id PK
    }

    spill_bookmark {
        text user_id PK
        uuid post_id PK
    }

    spill_vote {
        text user_id PK
        uuid post_id PK
        smallint option_index "0..3"
    }

    spill_report {
        uuid id PK
        uuid post_id FK
        uuid reply_id FK
        text account_id FK
        text reporter_id FK
        text reviewer_id FK
        text reason
        text status "open, resolved, dismissed"
        timestamptz created_at
        timestamptz reviewed_at
    }

    spill_moderation_event {
        bigint id PK
        uuid report_id
        text moderator_id
        text action "remove, dismiss, suspend, restore"
        timestamptz created_at
    }

    spill_account_status {
        text user_id PK
        uuid suspended_by_report
        timestamptz deleted_at
    }

    spill_write_limit {
        text user_id PK
        text action PK
        timestamptz window_start
        integer attempts
    }

    spill_campus_issue {
        uuid id PK
        text reporter_id FK
        text category
        text title "1..120 chars"
        text details "1..2000 chars"
        boolean sensitive
        text status "submitted, in_review, resolved, closed"
        timestamptz created_at
        timestamptz updated_at
    }

    spill_campus_issue_update {
        bigint id PK
        uuid issue_id FK
        text moderator_id FK
        text status
        text note "max 500 chars"
        timestamptz created_at
    }

    spill_preference {
        text user_id PK
        boolean anonymous_by_default
        text display_name
        text bio
        boolean reaction_notifications
        boolean reply_notifications
    }

    spill_muted_word {
        text user_id PK
        text word PK
    }

    spill_account_filter {
        text user_id PK
        text handle PK
        text kind PK "muted or blocked"
    }

    spill_follow {
        text follower_id PK
        text author_id PK
    }

    spill_hidden_post {
        text user_id PK
        uuid post_id PK
    }

    spill_notification {
        uuid id PK
        text user_id FK
        text actor_id FK
        uuid post_id FK
        uuid reply_id FK
        text kind "reply or like"
        timestamptz read_at
    }

    spill_sealed_identity {
        text user_id PK
        text original_handle
        text original_email
        timestamptz sealed_at
    }

    spill_identity_reveal_request {
        uuid id PK
        uuid report_id FK
        uuid post_id FK
        text requested_by FK
        text reason
        text certificate_ref
        text status "pending, approved, rejected"
        timestamptz created_at
        timestamptz resolved_at
    }

    spill_identity_reveal_approval {
        uuid request_id PK
        text approver_id PK
        text decision "approve or reject"
        text note
        timestamptz created_at
    }

    spill_identity_reveal_audit {
        bigint id PK
        uuid request_id FK
        text actor_id FK
        text event "requested, approved, rejected, revealed, viewed"
        text detail
        timestamptz created_at
    }

    user ||--o{ session : "holds"
    user ||--o{ account : "authenticates"
    user ||--o{ spill_post : "authors"
    user ||--o{ spill_reply : "writes"
    user ||--o| spill_account_status : "status"
    user ||--o| spill_preference : "configures"
    user ||--o| spill_sealed_identity : "seals"
    user ||--o{ spill_write_limit : "rate_limits"
    user ||--o{ spill_muted_word : "mutes_words"
    user ||--o{ spill_account_filter : "filters_handles"
    user ||--o{ spill_follow : "follows"
    user ||--o{ spill_hidden_post : "hides"
    user ||--o{ spill_notification : "receives"
    user ||--o{ spill_campus_issue : "submits"
    user ||--o{ spill_campus_issue_update : "reviews"
    user ||--o{ spill_report : "reports"

    spill_post ||--o| spill_post_image : "attaches"
    spill_post ||--o{ spill_reply : "threads"
    spill_reply ||--o{ spill_reply : "parents"
    spill_post ||--o{ spill_post_reaction : "likes"
    spill_reply ||--o{ spill_reply_reaction : "likes"
    spill_post ||--o{ spill_bookmark : "saves"
    spill_post ||--o{ spill_vote : "polls"
    spill_post ||--o{ spill_notification : "triggers"
    spill_post ||--o{ spill_report : "reported_in"
    spill_reply ||--o{ spill_report : "reported_in"

    spill_campus_issue ||--o{ spill_campus_issue_update : "timeline"

    spill_report ||--o{ spill_identity_reveal_request : "escalates_to"
    spill_post ||--o{ spill_identity_reveal_request : "targets"
    spill_identity_reveal_request ||--o{ spill_identity_reveal_approval : "collects"
    spill_identity_reveal_request ||--o{ spill_identity_reveal_audit : "audits"
```

### Privacy Partitioning & Data Lifecycle Controls

1. **Public Anonymous Masking (`community.ts` & `moderation.ts`)**:
   - `spill_post.author_id` always stores the real `"user".id` for ownership checks (`p.author_id = $1 AS owned`), notification targeting, and abuse accountability.
   - All public feed queries project `CASE WHEN p.anonymous THEN 'anonymous' ELSE u.name END AS author`, suppress `following` for anonymous posts, and skip account-filter/follow joins on anonymous authors so following or blocking a handle never leaks whether that handle authored an anonymous spill.
   - Standard moderation queries similarly mask anonymous post authors as `'Anonymous'`.
2. **Sealed Evidence Retention (`api/community/route.ts` `deleteAccount` + `reveal.ts`)**:
   - When an account requests deletion, the server checks for any open reports (`spill_report` on posts, replies, or account) or active reveal requests (`pending` / `approved` in `spill_identity_reveal_request`).
   - If any hold exists, the transaction snapshots `original_handle` and `original_email` into `spill_sealed_identity` and preserves the held post text/images while soft-deleting the post (`deleted_at`), scrubbing non-held content (`'Deleted spill'`, `'Deleted reply'`), revoking sessions/accounts/preferences/issues, and anonymizing `"user"` (`deleted-<id>`, `deleted-<id>@spill.invalid`).
3. **Immutable Append-Only Audit Tables**:
   - `spill_moderation_event` (`remove`, `dismiss`, `suspend`, `restore`), `spill_identity_reveal_audit` (`requested`, `approved`, `rejected`, `revealed`, `viewed`), and `spill_campus_issue_update` (`in_review`, `resolved`, `closed`) use `GENERATED ALWAYS AS IDENTITY` sequence keys and append-only `INSERT` semantics. Reveal audit and approval rows use `ON DELETE RESTRICT` on `"user"` references so keyholder audit trails cannot be orphaned.

---

## 7. Security Architecture & Defense-in-Depth Matrix

| Threat Vector | Implemented Control | Exact Code Location |
| --- | --- | --- |
| **CSRF / Cross-Origin Mutations** | Strict `Origin` vs `BETTER_AUTH_URL` / local host check (`isSpillRequestOrigin`) + `Content-Type: application/json` enforcement + byte-length body caps (`requestLimit`, `10_000` bytes). | `apps/web/src/server/auth.ts`, `apps/web/src/app/api/{community,issues,reveal}/route.ts` |
| **Privilege Escalation / Role Coupling** | Decoupled server-side RBAC allowlists requiring `emailVerified = true`: `SPILL_MODERATOR_EMAILS`, `SPILL_SENSITIVE_REVIEWER_EMAILS`, and `SPILL_REVEAL_APPROVER_EMAILS`. Standalone keyholders see only anonymous spill reports and reveal state (`onlyAnonymousSpills: !canModerate(user)`). | `apps/web/src/server/auth.ts`, `apps/web/src/app/admin/page.tsx`, `apps/web/src/server/moderation.ts`, `apps/web/src/app/api/reveal/route.ts` |
| **Sensitive Issue Leakage** | `sensitive = true` issues are hidden from non-sensitive moderators in queue queries, status updates, summary counts, and committee reports; `communityReport` hardcodes `sensitiveAccess = false`; examples/notes exclude `sensitive = true` rows. | `apps/web/src/app/api/issues/route.ts`, `apps/web/src/server/issue-reports.ts` |
| **Write Flooding & Brute Force** | Atomic PostgreSQL 1-hour sliding counters (`enforceHourlyLimit` on `spill_write_limit`) across 21 community actions, 2 issue actions, and 3 reveal actions (`429 RATE_LIMITED`), plus Better Auth DB-backed `rateLimit`. | `apps/web/src/server/rate-limit.ts`, `apps/web/src/app/api/{community,issues,reveal}/route.ts`, `apps/web/src/server/auth.ts` |
| **XSS, Clickjacking & Downgrades** | `poweredByHeader: false`, strict CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `X-DNS-Prefetch-Control: off`, conditional HSTS & `upgrade-insecure-requests`. | `apps/web/next.config.ts` |
| **EXIF Leaks, Polyglots & Pixel Bombs** | `sharp` (`limitInputPixels: 10_000_000`, `pages <= 1`) validates format, auto-rotates, resizes (`1600x1600`), re-encodes to WebP (`quality: 80`, strips metadata), caps at 768 KiB; served only to signed-in authorized viewers with `Cache-Control: private, no-store` and `nosniff`. | `apps/web/src/server/post-image.ts`, `apps/web/src/app/api/media/[postId]/route.ts` |
| **Account Enumeration & Token Log Leaks** | Non-enumerating Better Auth flows + `logging.incomingRequests.ignore` suppresses `/api/auth/verify-email`, `/api/auth/reset-password`, and `/reset-password` from HTTP request logs; zero PII sent to Ollama. | `apps/web/src/server/auth.ts`, `apps/web/next.config.ts`, `apps/web/src/server/publication-review.ts` |
| **Production Mailpit Misconfiguration** | `mailpitEnabled()` automatically returns `false` if `VERCEL_ENV` is set or `BETTER_AUTH_URL` is not `http://localhost` / `http://127.0.0.1`; `VERCEL_ENV === "production"` throws at startup without `RESEND_API_KEY` + `SPILL_EMAIL_FROM`. | `apps/web/src/server/auth.ts` |
| **Self-Reveal & Unilateral Unmasking** | `requestIdentityReveal` and `decideIdentityReveal` reject `author_id === actorId` (`403 CONFLICT_OF_INTEREST`), enforce `PRIMARY KEY (request_id, approver_id)` and `REQUIRED_REVEAL_APPROVALS = 3` inside `FOR UPDATE` transactions, and require an explicit audited `action="view"` call. | `apps/web/src/server/reveal.ts`, `apps/web/scripts/community-schema.sql` |
| **Suspended / Deleted Account Access** | `restrictedAccount()` runs on both Better Auth `session.create.before` and every `getSpillSession()` call; `reviewReport("suspend")` and `deleteAccount` immediately purge `"session"` rows. | `apps/web/src/server/auth.ts`, `apps/web/src/server/moderation.ts`, `apps/web/src/app/api/community/route.ts` |
| **Prompt Injection & Fail-Open Moderation** | `docs/ai-moderation.md` marks all draft/reply/OCR text untrusted; Ollama runs with `temperature: 0`, `think: false`, strict JSON `format: schema`, `parseDecision()` cross-field invariants, and `503` fail-closed rejection. | `docs/ai-moderation.md`, `apps/web/src/server/publication-review.ts`, `apps/web/src/app/api/community/route.ts` |

---

## 8. Architecture Decision Records (ADRs 001–006)

### ADR-001: Modular Monolith BFF (Next.js 16 Route Handlers) vs. Premature Microservices
- **Status**: Accepted
- **Context**: Spill serves a single university campus with tightly coupled transactional workflows (e.g., atomic post + image insertion, moderation action + session revocation + audit logging, 3-key reveal state + sealed identity checks).
- **Decision**: Consolidate UI rendering and API boundaries in `apps/web` (Next.js 16 App Router + Route Handlers) with strict domain separation under `apps/web/src/server/*`, communicating only with isolated infrastructure sidecars (PostgreSQL, Ollama, Mailpit/Resend).
- **Consequences**: Eliminates distributed transaction complexity, network hops, and multi-repo deployment overhead during campus pilot, while preserving clean internal module interfaces for future service extraction (Section 9).

### ADR-002: Local Dual-Model Ollama Pre-Publication Moderation (Zero PII Egress, Fail-Closed)
- **Status**: Accepted
- **Context**: Public posts and replies require nuanced toxicity, privacy/doxxing, and topic classification across English and Romanian without leaking campus member identities or sensitive student drafts to third-party cloud LLM APIs.
- **Decision**: Run local Ollama (`127.0.0.1:11434`, `OLLAMA_NO_CLOUD=1`) using `nemotron-3-nano:4b` for text and `qwen3-vl:4b-instruct` when an image is attached (`apps/web/src/server/publication-review.ts`). Constrain output to a 7-key JSON schema (`temperature: 0`, `think: false`) and fail closed with `503 MODERATION_UNAVAILABLE` if the model is unreachable or violates schema invariants.
- **Consequences**: Zero student PII or draft text leaves university infrastructure, and no unmoderated content can bypass review. Trade-off: requires local CPU/GPU capacity and enforces a 150s worst-case request timeout on writes.

### ADR-003: Role-Separated Three-Key Identity Reveal & Sealed Evidence Hold
- **Status**: Accepted
- **Context**: Pseudonymity must protect good-faith whistleblowers from unilateral unmasking by any single administrator, while still enabling lawful accountability for severe abuse even if an offender attempts to delete their account.
- **Decision**: Decouple `SPILL_REVEAL_APPROVER_EMAILS` from `SPILL_MODERATOR_EMAILS` (`apps/web/src/server/auth.ts`), require `REQUIRED_REVEAL_APPROVALS = 3` distinct keyholders inside `FOR UPDATE` transactions (`apps/web/src/server/reveal.ts`), log every lifecycle transition (`requested`, `approved`, `rejected`, `revealed`, `viewed`) to `spill_identity_reveal_audit`, and preserve held evidence in `spill_sealed_identity` across `deleteAccount`.
- **Consequences**: Prevents unilateral doxxing, self-reveal conflicts of interest, and evidence destruction; introduces operational coordination overhead among three keyholders for rare emergency escalations.

### ADR-004: Better Auth + Raw Parameterized `pg` SQL over Prisma ORM
- **Status**: Accepted
- **Context**: Core workflows depend on PostgreSQL-specific primitives—partial unique indexes with `NULLS NOT DISTINCT`, `FOR UPDATE OF` row locks, multi-table CTE writes (`WITH added AS (...)`), `LATERAL` joins, `generate_series` time buckets, and `bytea` storage.
- **Decision**: Use Better Auth (`better-auth`) for standardized credential/session/verification lifecycle (`apps/web/scripts/migrate.mjs`), paired with raw parameterized SQL via `pg.Pool` (`apps/web/src/server/db.ts`) and an explicit idempotent DDL migration script (`apps/web/scripts/community-schema.sql`).
- **Consequences**: Maximum query expressiveness, predictable execution plans, zero ORM runtime overhead, and native PostgreSQL constraint enforcement. Requires disciplined SQL review and parameterized `$1..$n` bindings across server modules.

### ADR-005: Sanitized WebP in PostgreSQL `bytea` behind `/api/media/[postId]` Abstraction
- **Status**: Accepted
- **Context**: Uploaded campus photos can contain EXIF GPS coordinates, polyglot payloads, or oversized bitmaps, and must never be publicly accessible via unauthenticated static bucket URLs once hidden, blocked, or deleted.
- **Decision**: Sanitize every upload via `sharp` (`apps/web/src/server/post-image.ts`) into a stripped `<= 768 KiB` WebP stored in `spill_post_image.bytes`, and expose it solely through `GET /api/media/[postId]`, which enforces session authentication, hidden-post, and account-filter checks on every request.
- **Consequences**: Atomic consistency with `spill_post` inserts/deletes and zero orphan objects in local/pilot deployments. Storage grows inside PostgreSQL until extracted to S3/MinIO behind the same `/api/media/[postId]` route.

### ADR-006: Dual-Mode Architecture (Browser-Local Demo + Live PostgreSQL) & Multi-Tier Testing
- **Status**: Accepted
- **Context**: UI iteration and automated browser testing must remain fast without mandatory external infrastructure, while production safety guarantees (SQL locks, Mailpit verification, Ollama fail-closed checks, 3-key reveal) require full-stack verification.
- **Decision**: Maintain a clean boundary in `SpillProvider` (`apps/web/src/providers/spill-provider.tsx`) between browser-local demo repositories (`src/repositories/*`, active when `SPILL_MODE !== "live"`) and live PostgreSQL APIs (`SPILL_MODE=live`). Verify behavior across three tiers:
  1. **Unit & Component (`npm test`)**: Vitest (`apps/web/vitest.config.mts`, `apps/web/src/__tests__/*.test.*`).
  2. **Demo UI E2E (`npm run test:e2e`)**: Playwright against `apps/web/tests/frontend.spec.ts`.
  3. **Full-Stack Live Integration (`npm run test:live`)**: `apps/web/scripts/test-live.mjs` builds the Next.js app, provisions an ephemeral local PostgreSQL database, connects to Mailpit and intercepts Ollama requests in-process via `mock-publication-provider.mjs`, and exercises real auth, moderation, 3-key reveal, sealed identity hold, rate limits, and issue reporting in Chromium.
- **Consequences**: High confidence across both client UX and real SQL/auth invariants, at the cost of keeping demo repositories aligned with live API types.

---

## 9. Evolution Path to Distributed Multi-Service Production

Each internal domain module in `apps/web/src/server/` is already isolated behind typed function signatures and HTTP Route Handler contracts, enabling incremental extraction without breaking frontend callers:

| Current Module / Seam | Target Extracted Service | Data Ownership Boundary | Extraction Trigger | Preserved Interface Contract |
| --- | --- | --- | --- | --- |
| `apps/web/src/server/publication-review.ts` | **AI Moderation Gateway Service** (Python/Node + vLLM/Ollama GPU pool) | Stateless inference; reads versioned `ai-moderation.md` policy config | P95 moderation latency > 3s or concurrent upload spikes across campus | `reviewPublication(draft)` -> HTTP `POST /v1/review` returning exact 7-key `PublicationReview` JSON schema |
| `apps/web/src/server/reveal.ts` & `issue-reports.ts` | **Governance & Institutional Reporting Service** | Owns `spill_identity_reveal_*`, `spill_sealed_identity`, `spill_campus_issue*` | Need for isolated compliance audit DB, scheduled PDF/Markdown committee digests, or dedicated auditor network | `/api/reveal` and `/api/issues` BFF routes proxy to internal gRPC/REST governance service |
| `apps/web/src/server/post-image.ts` & `/api/media/[postId]` | **Object Storage (S3 / MinIO) + Image Worker** | Moves `spill_post_image.bytes` out of PG into encrypted object buckets keyed by `post_id` | Database storage > 50 GiB or backup window SLA pressure | `GET /api/media/[postId]` continues auth/visibility SQL check, then streams from S3/MinIO or issues short-lived internal proxy fetch |
| `apps/web/src/server/rate-limit.ts` | **Redis Rate-Limit Store** | Ephemeral sliding-window / token-bucket counters (replacing `spill_write_limit` writes) | High write concurrency causing PG row-lock contention on `spill_write_limit` | `enforceHourlyLimit(userId, action, limit)` async signature remains unchanged |
| `apps/web/src/server/auth.ts` | **UPT Institutional SAML 2.0 / OIDC SSO** | Federated university directory claims mapped to `"user"` pseudonyms & role claims | Official UPT IT identity federation approval | `getSpillSession(headers)` and RBAC predicates (`canModerate`, `canReviewSensitiveIssues`, `canApproveReveal`) remain identical |
