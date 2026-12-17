# Deploy Spill on Hostico Business

Run the frontend and backend together as one Next.js application in Hostico's cPanel. Use PostgreSQL for shared data, Resend for verification and password reset emails, and Ollama on your Ubuntu PC for moderation. The browser only talks to Spill. The Spill backend calls Ollama through an authenticated HTTPS tunnel.

The examples use `spill.example.com` for the public app, `moderation.example.com` for the model endpoint, and `mail.example.com` for the sender. Replace all three with your own names. The model endpoint can use a separate domain already managed in Cloudflare.

## 1. Confirm what your Hostico account supports

1. In cPanel, look for **Software → Setup Node.js App** and **Advanced → Terminal**. Ask Hostico to enable Terminal if it is missing. Hostico documents cPanel Terminal access on Business shared plans. Its shared Business plan documentation lists external SSH access as unavailable. [Hostico Node.js guide](https://hostico.ro/docs/lansare-unei-aplicatii-nodejs-pe-serverele-de-tip-shared-cu-cpanel/) · [Hostico Terminal and SSH policy](https://hostico.ro/faq/oferiti-acces-ssh/)
2. Confirm that the Node.js selector offers **22.13 or later**. Ask technical support whether the account can run `npm ci --include=dev` and `npm run build` in an npm workspace and use `sharp` on this server. Hostico documents Node.js 22 as its command-line default, but check the actual version on your account. [Hostico Node.js versions](https://hostico.ro/faq/ce-este-nodejs/)
3. Ask whether **PostgreSQL** is available on your account. If it is unavailable, ask whether Node.js applications can open outbound TCP connections to a managed PostgreSQL hostname on port `5432`. Ask whether outbound HTTPS on port `443` can reach `api.resend.com` and your model endpoint, and whether builds can reach npm and Google Fonts. Hostico's cPanel database guide covers MySQL. Spill requires PostgreSQL. [Hostico cPanel database guide](https://hostico.ro/docs/creare-unei-baze-de-date-in-panoul-cpanel/)
4. Ask how long Apache/Passenger permits an HTTP request to wait for the Node.js response, and confirm the request body limit for photo posts. Spill's moderation call can wait up to **150 seconds** and the request to publish stays open while moderation runs. The shortest timeout across Hostico, the tunnel, and Spill determines what can finish. [Passenger on CloudLinux](https://docs.cloudlinux.com/cloudlinuxos/cloudlinux_os_components/) · [Cloudflare timeout](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/)

If the account cannot provide PostgreSQL connectivity, complete the build, or reliably handle moderation requests, use a VPS for the Next.js app and point your Hostico-managed DNS at it. If only model inference is slow, keep the app on Hostico and move Ollama to a GPU machine using the same tunnel setup below.

## 2. Set up the site, database, and email

1. In **cPanel → Domains**, add `spill.example.com` with its own document root. At your authoritative DNS provider, point the app hostname to the account using the records Hostico gives you. In cPanel, check **SSL/TLS Status** and issue or confirm the certificate with AutoSSL. Open `https://spill.example.com` and verify the certificate before configuring sign-in. Keep the existing mail records if you move a DNS zone.
2. If Hostico offers PostgreSQL, create a database and an app user with permissions to create and modify tables in the app schema, then obtain the connection string from support. Otherwise, create a dedicated PostgreSQL database on a managed provider such as Neon in a nearby EU region. Copy its direct connection string, with the TLS parameters supplied by the provider. Keep a database backup before migrating an existing instance. [Neon connection setup](https://neon.com/docs/connect/connect-from-any-app)
3. In Resend, add and verify the sender domain `mail.example.com` using the DNS records Resend displays. Create a sending API key and choose a From address such as `no-reply@mail.example.com`. Enter the key only on the server. [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction)

## 3. Install and test Ollama on Ubuntu

The i3-8100 has four cores and AVX2. With 16 GB of RAM, it is a reasonable starting point for testing these two 4B models one at a time. Cold starts, photos, and concurrent requests can make CPU inference much slower. Measure both models using real Spill requests before depending on this setup for public traffic. [Intel i3-8100 specifications](https://www.intel.com/content/www/us/en/products/sku/126688/intel-core-i38100-processor-6m-cache-3-60-ghz/specifications.html) · [Nemotron text model](https://ollama.com/library/nemotron-3-nano:4b) · [Qwen vision model](https://ollama.com/library/qwen3-vl:4b-instruct)

1. On Ubuntu, install Ollama. On a headless machine, keep it enabled across reboots. [Ollama Linux installer](https://ollama.com/download/linux)

   ```bash
   curl -fsSL https://ollama.com/install.sh -o /tmp/install-ollama.sh
   less /tmp/install-ollama.sh
   sh /tmp/install-ollama.sh
   sudo systemctl edit ollama.service
   ```

2. Add this override in the editable part of the systemd file. Keep Ollama on loopback and let the tunnel handle outside requests. [Ollama configuration reference](https://github.com/ollama/ollama/blob/main/docs/faq.mdx) · [Ollama environment variables](https://github.com/ollama/ollama/blob/main/envconfig/config.go)

   ```ini
   [Service]
   Environment="OLLAMA_HOST=127.0.0.1:11434"
   Environment="OLLAMA_NO_CLOUD=1"
   Environment="OLLAMA_NUM_PARALLEL=1"
   Environment="OLLAMA_MAX_LOADED_MODELS=1"
   ```

3. Start the service, download both models, and check that Ollama can load the text model. The two downloads use about 6 GB combined. Leave additional free space for updates and Ubuntu.

   ```bash
   sudo systemctl enable --now ollama.service
   sudo systemctl restart ollama.service
   ollama pull nemotron-3-nano:4b
   ollama pull qwen3-vl:4b-instruct
   ollama list
   curl -fsS http://127.0.0.1:11434/api/tags
   ollama run nemotron-3-nano:4b 'Reply with OK.'
   ollama ps
   ```

## 4. Connect Hostico to Ollama over HTTPS

1. In Cloudflare Zero Trust, create a **service token** named `spill-hostico`. Save its Client ID and Client Secret. Create a **self-hosted Access application** covering the entire `moderation.example.com` hostname, with a **Service Auth** policy that includes only this token. Create this policy before publishing the hostname. [Cloudflare service token setup](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)
2. In **Networking → Tunnels**, create a remotely managed tunnel. Choose the Ubuntu/Debian connector for your architecture. Run the install command supplied by Cloudflare on Ubuntu and check that the connector is healthy and `cloudflared` is active. The tunnel makes an outbound connection from home. Leave router forwarding for `11434` disabled. [Cloudflare Tunnel setup](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)
3. Add a **Published application** route for `moderation.example.com`. Set the path to `^/api/chat$`, choose **HTTP**, and set the service address to `127.0.0.1:11434`. If the origin settings ask for an HTTP Host Header, use `localhost:11434`. This makes `/api/chat` the only Ollama path published by the tunnel. Keep the Access policy on the whole hostname. [Cloudflare path routing](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/#2-add-a-route)
4. From cPanel Terminal, confirm that a request without credentials receives an Access denial (usually `401` or `403`). Proceed once you have confirmed the denial. An Ollama JSON error means the request reached the model service.

   ```bash
   curl -sS -i \
     -H 'Content-Type: application/json' --data '{}' \
     https://moderation.example.com/api/chat
   ```

## 5. Prepare the Spill source for cPanel

1. On your computer, use the repository root to prepare the deployment copy. Keep the workspace layout, including `package.json`, `package-lock.json`, `apps/web`, and `docs/ai-moderation.md`. A Git archive of a committed revision is a clean starting point. Add the wrapper and provider edits below to that deployment copy. Keep production credentials and `node_modules` out of the upload.
2. Create `hostico-server.cjs` at the deployment copy's repository root. Passenger uses the first HTTP server that calls `listen()`. The working directory below also lets Spill locate the moderation prompt. [Next.js custom server](https://nextjs.org/docs/app/guides/custom-server) · [Passenger port binding](https://www.phusionpassenger.com/docs/advanced_guides/in_depth/node/reverse_port_binding.html)

   ```js
   const { createServer } = require('node:http');
   const path = require('node:path');
   const next = require('next');

   const webDir = path.join(__dirname, 'apps', 'web');
   process.chdir(webDir);
   const app = next({ dev: false, dir: webDir });
   const handle = app.getRequestHandler();

   app.prepare().then(() => {
     createServer(handle).listen(Number(process.env.PORT || 3000), '127.0.0.1');
   }).catch((error) => {
     console.error('Spill could not start.', error);
     process.exitCode = 1;
   });
   ```

3. In `apps/web/src/server/publication-review.ts`, replace the block starting at `const host = ...` and ending at the `headers: { "Content-Type": "application/json" },` property of its existing `fetch` with the code below. Keep the rest of the `fetch` options, JSON schema, and response validation. The app currently accepts local Ollama hosts. This edit adds an explicit server-configured HTTPS route and sends the Access credentials only to that endpoint.

   ```ts
   const chatUrl = process.env.SPILL_OLLAMA_CHAT_URL?.trim();
   const headers: Record<string, string> = { "Content-Type": "application/json" };
   let endpoint: URL;

   if (chatUrl) {
     endpoint = new URL(chatUrl);
     const clientId = process.env.SPILL_OLLAMA_ACCESS_CLIENT_ID?.trim();
     const clientSecret = process.env.SPILL_OLLAMA_ACCESS_CLIENT_SECRET?.trim();
     if (endpoint.protocol !== "https:" || endpoint.port || endpoint.pathname !== "/api/chat"
       || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
       || !clientId || !clientSecret) return null;
     headers["CF-Access-Client-Id"] = clientId;
     headers["CF-Access-Client-Secret"] = clientSecret;
   } else {
     const host = process.env.SPILL_OLLAMA_HOST?.trim() || "127.0.0.1";
     const port = Number(process.env.SPILL_OLLAMA_PORT || 11434);
     if (!allowedOllamaHosts.has(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
     endpoint = new URL(`http://${host}:${port}/api/chat`);
   }

   const response = await fetch(endpoint, {
     method: "POST",
     headers,
   ```

4. Zip the prepared source and use **File Manager** to upload and extract it under `~/spill`, outside `public_html`. Verify that `~/spill/package.json` and `~/spill/hostico-server.cjs` exist at that level. Remove the uploaded archive from the server after extraction.

## 6. Build, migrate, and start in cPanel

1. Create `~/spill/apps/web/.env.production.local` in File Manager or Terminal. The file is read by Next.js in production. Generate `BETTER_AUTH_SECRET` once with `openssl rand -hex 32`, store the output in this file, and reuse it on future deployments. Replace the sample values before running the build.

   ```dotenv
   SPILL_MODE=live
   DATABASE_URL=postgresql://ROLE:PASSWORD@DB_HOST:5432/DATABASE?sslmode=require
   BETTER_AUTH_URL=https://spill.example.com
   BETTER_AUTH_SECRET=REPLACE_WITH_GENERATED_SECRET
   SPILL_MAILPIT=0
   RESEND_API_KEY=REPLACE_WITH_RESEND_KEY
   SPILL_EMAIL_FROM=no-reply@mail.example.com
   SPILL_MODERATOR_EMAILS=moderator@example.com
   SPILL_SENSITIVE_REVIEWER_EMAILS=moderator@example.com
   SPILL_REVEAL_APPROVER_EMAILS=moderator@example.com,keyholder2@example.com,keyholder3@example.com
   SPILL_OLLAMA_CHAT_URL=https://moderation.example.com/api/chat
   SPILL_OLLAMA_ACCESS_CLIENT_ID=REPLACE_WITH_ACCESS_CLIENT_ID
   SPILL_OLLAMA_ACCESS_CLIENT_SECRET=REPLACE_WITH_ACCESS_CLIENT_SECRET
   SPILL_OLLAMA_TEXT_MODEL=nemotron-3-nano:4b
   SPILL_OLLAMA_VISION_MODEL=qwen3-vl:4b-instruct
   ```

   Paste the real database URL exactly as provided. For campus-only signups, add `SPILL_ALLOWED_EMAIL_DOMAINS` with the approved domains and ensure every intended moderator and keyholder can register. Use real email addresses that each individual can verify. The production database should start without demo accounts. See [Admin access](admin-access.md).

2. In **Setup Node.js App → Create Application**, select a supported Node version, set **Application mode** to **Production**, **Application root** to `spill`, **Application URL** to `spill.example.com` at `/`, and **Application startup file** to `hostico-server.cjs`. Use a log file under your private home directory. The app can show a startup error until the production build and database migration finish. [Hostico cPanel application setup](https://hostico.ro/docs/lansare-unei-aplicatii-nodejs-pe-serverele-de-tip-shared-cu-cpanel/)
3. Open cPanel Terminal and run the virtual environment activation command shown for this application in **Setup Node.js App**. Then run the commands below from the same terminal. Use the `npm` in the activated environment. If npm reports a Node.js Selector `node_modules` conflict, ask Hostico how to install the workspace in its application environment. Keep the server-provided module layout in place.

   ```bash
   cd ~/spill
   chmod 600 apps/web/.env.production.local
   node --version
   npm ci --include=dev
   npm run build
   node --env-file=apps/web/.env.production.local apps/web/scripts/migrate.mjs
   ```

4. Return to **Setup Node.js App** and click **Restart**. Open the public HTTPS URL and `/api/health`. A ready instance returns `{"status":"ok","mode":"live","database":"ok"}`. If it reports demo mode, check the selected app root and the production env file, then restart. If it reports a database error, verify the host, TLS settings, permissions, and outbound connectivity.

## 7. Verify before sharing the URL

1. Register a real test account, follow the verification email, then sign in. Request a password reset and check that both links use the public HTTPS origin. Confirm that a verified moderator can open `/admin` and `/issues?desk=1` and that an ordinary member cannot open the desk.
2. Use synthetic content to publish a text post, a reply, and a post with a small photo. Time the requests from submission to result. Test once after an idle period, repeat with each model warm, then try two submissions close together. During the tests, run `ollama ps` and `journalctl -u ollama -f` on Ubuntu. The same test applies if you rent a GPU host for Ollama.
3. Check that failing or unavailable AI review leaves the draft unpublished. A `524` from Cloudflare means the origin response exceeded its proxy deadline, documented as 125 seconds by default. Hostico can have a lower limit. Aim for comfortable headroom below both during cold photo requests. If the home PC misses that target at the expected load, move the two Ollama models to a GPU host and point the protected tunnel to that machine. If Apache/Passenger is the constraint, move the app to a VPS with request timeouts you can configure. [Cloudflare error 524](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/) · [Ollama GPU support](https://docs.ollama.com/gpu)

## 8. Deploy updates

Back up PostgreSQL and keep the previous source release. Upload the updated source with the Passenger wrapper and remote model configuration preserved. Run the install, build, and migration commands from step 6 before restarting the app. Repeat the health, login, and posting checks after each deployment. Keep the Ubuntu host awake while relying on it for moderation and rotate the service token before it expires.
