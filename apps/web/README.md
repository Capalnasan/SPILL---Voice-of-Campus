# Spill Web (`@spill/web`)

Next.js 16 and React 19 web application for Spill.

See the root [README.md](../../README.md) for full setup, local PostgreSQL + Mailpit + Ollama instructions, demo seeding (`npm run db:seed`), production startup (`npm run start:live`), and reverse-proxy deployment.

## Workspace scripts

Run from `apps/web` (or via `npm run <script> --workspace=@spill/web` from the repository root):

- `npm run dev` — start the Next.js development server
- `npm run build` — create the production Next.js build
- `npm run start` — serve the production build
- `npm run typecheck` — run `tsc --noEmit`
- `npm run lint` — run ESLint (`--max-warnings=0`)
- `npm run test` — run Vitest unit and component tests
- `npm run test:e2e` — run Playwright browser smoke tests
