# Infrastructure

Containerized local and self-hosted deployment configuration for Spill (`@spill/web`).

## Files

- [`docker-compose.yml`](../docker-compose.yml): Multi-profile Docker Compose topology.
- [`infra/docker/web.Dockerfile`](./docker/web.Dockerfile): Multi-stage `node:22-bookworm-slim` production build for `@spill/web`.
- [`infra/nginx/spill.conf`](./nginx/spill.conf): Nginx reverse-proxy config for the Compose `full` profile and a commented HTTPS template for Hostico / VPS hosting.

## Container Topology

### Default services (`docker compose up -d`)

- `postgres` (`postgres:17-alpine`, `127.0.0.1:55432:5432`): Local PostgreSQL database with healthcheck and persistent `spill-postgres` volume.
- `mailpit` (`axllent/mailpit:v1.27.4`, `127.0.0.1:8025:8025`): Local SMTP/web inbox with persistent `spill-mail` volume.

### Tools profile (`docker compose --profile tools up -d`)

- `adminer` (`adminer:6`, `127.0.0.1:8081:8080`): Database UI targeting `postgres`.

### Full containerized stack (`docker compose --profile full up -d --build`)

- `web` (built from `infra/docker/web.Dockerfile`, `127.0.0.1:3000:3000`): Runs Next.js production server as non-root `node` user with `/api/health` Docker healthcheck, `SPILL_MODE=live`, and internal `DATABASE_URL` pointing to `postgres:5432`. Optional secrets and overrides are loaded from `apps/web/.env.local` if present.
- `proxy` (`nginx:1.27-alpine`, `127.0.0.1:8080:80`): Reverse proxy mounting `infra/nginx/spill.conf`, forwarding traffic to `web:3000` once `web` is healthy.

## Host Ollama Bridge

`web` sets `SPILL_OLLAMA_HOST=host.docker.internal` (with `extra_hosts: ["host.docker.internal:host-gateway"]`) and `SPILL_OLLAMA_PORT` (default `11434`). `apps/web/src/server/publication-review.ts` strictly allowlists `127.0.0.1`, `localhost`, and `host.docker.internal` so the containerized app can reach Ollama running on the host without exposing arbitrary SSRF targets. Ensure Ollama on the host is listening on an interface reachable from Docker when using the `full` profile.

## Migrations and Demo Seed Inside Docker

Run schema migrations and optional demo seeding inside the running `web` container:

```bash
docker compose --profile full exec web node scripts/migrate.mjs
docker compose --profile full exec web node scripts/seed-demo.mjs
```

## Adapting `infra/nginx/spill.conf` for Hostico HTTPS

1. If Nginx runs directly on the Hostico VPS host (outside Compose), change `server web:3000;` in `upstream spill_web` to `server 127.0.0.1:3000;`.
2. Uncomment the HTTPS `server { listen 443 ssl http2; ... }` block in `infra/nginx/spill.conf`, set your `server_name` and TLS certificate paths, and redirect port 80 HTTP traffic to HTTPS.
3. Ensure `X-Forwarded-Proto https`, `X-Real-IP`, and `X-Forwarded-For` headers are preserved, and configure `SPILL_IP_HEADER` / `SPILL_TRUSTED_PROXIES` and `BETTER_AUTH_URL=https://...` in your production environment.
