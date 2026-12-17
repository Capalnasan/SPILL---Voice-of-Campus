# SPILL on Hostico cPanel

| Setting | Value |
|---|---|
| Application | `https://vegasoftware.ro/vladcapa/` |
| cPanel | `https://vegasoftware.ro:2083/` |
| Authorized application root | `/home/rctcvope/public_html/vladcapa/` |
| FTPS | `glcv3.hostico.ro:21`, explicit TLS, passive mode, validated certificate |
| FTP account | `vladcapa@vegasoftware.ro` |
| Runtime | Linux x86-64, Node.js 24, production Passenger application scoped to `/vladcapa` |
| Database | MariaDB 11.4, dedicated MySQL database `rctcvope_spill` in cPanel |

SPILL uses Next.js, React, TypeScript, Better Auth, Sharp, Resend, and Ollama. Next.js serves the landing pages, logged-in app, manifest, compiled assets, and `/api/{auth,health,community,issues,reveal,media}` under `/vladcapa`. Hostico's MariaDB stores accounts, community data, and uploaded images. The release includes the built server and traced production dependencies. Passenger starts `.spill-runtime/spill-server.cjs`. Its working deployment directory is the authorized application root.

## Confirm hosting and scope

1. In **cPanel → FTP Accounts**, find the exact account and verify its physical Directory and the TLS hostname shown under **Configure FTP Client**. Have Hostico confirm the directory and its parents resolve to the specified physical path without symlinks, and that FTPS reports symlinks as such or restricts their traversal. The authenticated FTP working directory is relative to the configured account root. The script compares the exact mapping and checks remote types before changing directories. A similar folder name is insufficient.

   | cPanel FTP account root | FTP-visible target |
   |---|---|
   | `/home/rctcvope/public_html/vladcapa` | `/` within the SPILL FTP account |
   | `/home/rctcvope/public_html` | `/vladcapa` |
   | `/home/rctcvope` | `/public_html/vladcapa` |

2. Verify an existing **Setup Node.js App** or Hostico-managed Passenger binding in production mode. Its application root must be `public_html/vladcapa`, URL must be `vegasoftware.ro/vladcapa`, startup file must be `.spill-runtime/spill-server.cjs`, and the request path received by Next.js must retain `/vladcapa`. Confirm that `tmp/restart.txt` restarts this application and that the runtime has Linux x86-64, Node.js 24, compatible glibc (at least 2.28), and GNU tar. Verify a request timeout that allows Ollama's processing window of up to 150 seconds and a request-body limit that accepts supported image uploads.
3. If this binding is absent, give Hostico the parameters in step 2 and ask whether they can provision it with changes confined to the authorized directory. CloudLinux's standard Node.js Selector can create a virtual environment under the account home and register configuration outside the app root. Creating the app through that workflow requires separate authorization if it will write outside the approved directory. Keep the shared site and its root `.htaccess` untouched. If runtime provisioning under the scope is unavailable, this deployment is blocked. [Hostico Node.js guide](https://hostico.ro/docs/lansare-unei-aplicatii-nodejs-pe-serverele-de-tip-shared-cu-cpanel/) · [CloudLinux CLI reference](https://docs.cloudlinux.com/cloudlinuxos/command-line_tools/) · [Passenger sub-URI deployment](https://www.phusionpassenger.com/docs/advanced_guides/deployment_and_scaling/apache/deploy/node/)
4. In **cPanel → Manage My Databases**, provision a dedicated MySQL/MariaDB user and assign it only to `rctcvope_spill`. In **phpMyAdmin**, select the empty `rctcvope_spill` database before importing `apps/web/scripts/mariadb-schema.sql`. The file creates the Better Auth and application tables. Confirm access from the Hostico runtime using the new MySQL user's credentials. Verify outbound HTTPS access to Resend and the moderation provider before activating the release.

## Server environment

Set these in the scoped Node.js app's private runtime configuration. Keep secrets out of the web directory, FTP archive, shell history, source control, and chat.

| Variable | Required value or purpose |
|---|---|
| `BETTER_AUTH_URL` | `https://vegasoftware.ro/vladcapa` |
| `BETTER_AUTH_SECRET` | Stable, cryptographically generated secret of at least 32 characters |
| `DATABASE_URL` | `mysql://MYSQL_USER:URL_ENCODED_PASSWORD@localhost:3306/rctcvope_spill`. Use the host and TLS settings confirmed by Hostico. |
| `RESEND_API_KEY`, `SPILL_EMAIL_FROM` | Transactional sending key and existing verified sender |
| `SPILL_OLLAMA_CHAT_URL` | Hosted HTTPS `/api/chat` URL if loopback Ollama is unavailable |
| `SPILL_OLLAMA_ACCESS_CLIENT_ID`, `SPILL_OLLAMA_ACCESS_CLIENT_SECRET` | Service-token pair for the hosted Ollama route |
| `SPILL_OLLAMA_TEXT_MODEL`, `SPILL_OLLAMA_VISION_MODEL` | Optional model overrides, defaulting to `nemotron-3-nano:4b` and `qwen3-vl:4b-instruct` |
| `SPILL_GEMINI_API_KEY`, `SPILL_GEMINI_MODEL` | Optional Gemini moderation for demonstrations using synthetic content. Setting the key selects Gemini. The model defaults to `gemini-3.1-flash-lite`. |
| `SPILL_ALLOWED_EMAIL_DOMAINS` | `upt.ro,*.upt.ro` permits UPT's root domain and its subdomains for registration |
| `SPILL_MODERATOR_EMAILS`, `SPILL_SENSITIVE_REVIEWER_EMAILS`, `SPILL_REVEAL_APPROVER_EMAILS` | Optional comma-separated role allowlists |
| `SPILL_IP_HEADER`, `SPILL_TRUSTED_PROXIES` | Optional Hostico-verified proxy IP configuration |

The launcher sets `SPILL_MODE=live` and disables Mailpit. The Windows build script sets `NEXT_PUBLIC_SPILL_BASE_PATH=/vladcapa` at build time. The `NEXT_PUBLIC_` prefix makes a value public. An unavailable moderation endpoint causes publication to fail closed. Use a protected endpoint with the two Access token values configured in the app, or verify the local Ollama endpoint and models in the hosting runtime.

## Build, inspect, and publish

Use Windows PowerShell, Python 3.11+ with the Windows `py` launcher, and WSL Ubuntu with Linux x86-64 Node.js 24 and npm. Specify `-WslDistribution` for another compatible distribution. The build requires npm registry and Google Fonts access. It runs `npm ci --no-audit --no-fund` and `npm run build` in a clean WSL staging directory.

```powershell
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
.\deploy.ps1 -DryRun
```

The dry run produces a SHA-256-named Linux release archive and a file manifest under `out/spill-hostico/vladcapa/`. It uses no remote connection. To read the remote directory with zero writes, use `-Inspect`. The masked runtime password prompt appears only after TLS certificate verification.

```powershell
.\deploy.ps1 -Inspect -VerifiedFtpRoot '/home/rctcvope/public_html/vladcapa'
.\deploy.ps1 -RuntimeReady -VerifiedFtpRoot '/home/rctcvope/public_html/vladcapa'
```

Use the verified FTP root from the table in these examples. Without the FTP root option, the script prompts for the independently verified path. `-RuntimeReady` confirms the Passenger and service prerequisites have been checked. The script stops on unexpected remote entries so they can be inspected and backed up before any intentional overwrite. It verifies a private-runtime HTTP denial before uploading application files. FTPS sends staged files and reads them back for size and SHA-256 verification before renaming them. It keeps existing release archives and backs up the small control files it replaces.

For updates, rerun the production command. Keep deployments serialized. The script reuses a byte-identical archive already on the server, publishes a version pointer and writes the local Passenger restart marker. It checks the deployed version through HTTPS and restores the previous pointer on a failed readiness check when a prior release is available. If dependency or schema changes accompany the update, coordinate the database provisioning separately.

## Troubleshooting

- **Certificate mismatch**. The account's cPanel shows `ftp.vegasoftware.ro`, whose certificate fails hostname validation. `glcv3.hostico.ro` resolves to the same server and passed certificate verification on port 21. The website hostname and cPanel port serve different purposes.
- **Unverified target, symbolic link, or unexpected file**. Review the exact root and directory listing in cPanel or with Hostico. Resolve the discrepancy before making remote changes.
- **HTTP 403 on the homepage**. Verify the app binding, the scope of any inherited rewrite rules, and the startup file. The private runtime probe is expected to return HTTP 403 while the homepage returns HTTP 200 after publication.
- **HTTP 404 on assets or sign-in**. Check the forwarding of the original `/vladcapa/` URI and build base path.
- **HTTP 500 or readiness timeout**. Inspect the scoped Passenger log and check the Node version, available disk and memory, MariaDB connectivity and schema, environment variables, and restart marker support.
- **FTP interruption**. The script may retain a uniquely named `pending-*` file. Final paths are renamed only after verification. After the connection recovers, pass `-Release '<archive SHA-256>'` with the production arguments to retry that exact local build. The script never deletes remote files.
