import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { after } from "next/server";
import { getDatabase } from "./db";
import { appBasePath, appPath } from "@/lib/app-path";
import { isAllowedEmailDomain } from "@/lib/email-domains";

export function isLiveMode() {
  return process.env.SPILL_MODE === "live" || process.env.VERCEL_ENV === "production";
}

export function hasAuthEmail() {
  return mailpitEnabled() || Boolean(process.env.RESEND_API_KEY && process.env.SPILL_EMAIL_FROM);
}

function mailpitEnabled() {
  return Boolean(
    process.env.SPILL_MAILPIT === "1"
    && !process.env.VERCEL_ENV
    && process.env.BETTER_AUTH_URL
    && localAuthHosts(process.env.BETTER_AUTH_URL).length > 0,
  );
}

function localAuthHosts(baseURL: string) {
  if (process.env.VERCEL_ENV) return [];
  try {
    const { hostname, protocol, port } = new URL(baseURL.trim());
    if (protocol !== "http:" || (hostname !== "localhost" && hostname !== "127.0.0.1")) return [];
    return ["localhost", "127.0.0.1"].map((host) => port ? `${host}:${port}` : host);
  } catch {
    return [];
  }
}

export function allowedEmailDomains() {
  return (process.env.SPILL_ALLOWED_EMAIL_DOMAINS ?? "")
    .toLowerCase()
    .split(",")
    .map((domain) => domain.trim())
    .filter(Boolean);
}

export function isSpillRequestOrigin(request: Request) {
  const baseURL = process.env.BETTER_AUTH_URL;
  if (!baseURL) return false;
  const allowedHosts = localAuthHosts(baseURL);
  const host = request.headers.get("host");
  if (allowedHosts.length) {
    return host !== null && allowedHosts.includes(host) && request.headers.get("origin") === `http://${host}`;
  }
  try {
    return request.headers.get("origin") === new URL(baseURL.trim()).origin;
  } catch {
    return false;
  }
}

export function canModerate(user: { email: string; emailVerified: boolean }) {
  return user.emailVerified && moderatorEmails().includes(user.email.toLowerCase());
}

export function moderatorEmails() {
  return (process.env.SPILL_MODERATOR_EMAILS ?? "").toLowerCase().split(",").map((email) => email.trim()).filter(Boolean);
}

export function canReviewSensitiveIssues(user: { email: string; emailVerified: boolean }) {
  const configured = process.env.SPILL_SENSITIVE_REVIEWER_EMAILS ?? (mailpitEnabled() ? "moderator@spill.test" : "");
  return canModerate(user)
    && configured.toLowerCase().split(",").map((email) => email.trim()).filter(Boolean).includes(user.email.toLowerCase());
}

export function revealApproverEmails() {
  return (process.env.SPILL_REVEAL_APPROVER_EMAILS ?? "").toLowerCase().split(",").map((email) => email.trim()).filter(Boolean);
}

export function canApproveReveal(user: { email: string; emailVerified: boolean }) {
  return user.emailVerified && revealApproverEmails().includes(user.email.toLowerCase());
}

export function canAccessModerationDesk(user: { email: string; emailVerified: boolean }) {
  return canModerate(user) || canApproveReveal(user);
}

async function restrictedAccount(id: string) {
  const { rowCount } = await getDatabase().query(`SELECT 1 FROM spill_account_status
    WHERE user_id = $1 AND (suspended_by_report IS NOT NULL OR deleted_at IS NOT NULL)`, [id]);
  return Boolean(rowCount);
}

export async function getSpillSession(headers: Headers) {
  const session = await getAuth().api.getSession({ headers });
  if (!session || await restrictedAccount(session.user.id)) return null;
  return session;
}

function sendAccountEmail(to: string, subject: string, text: string) {
  after(async () => {
    try {
      const local = mailpitEnabled();
      const headers = { "Content-Type": "application/json", ...(!local && { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }) };
      const content = local ? { From: { Email: "mail@spill.test", Name: "Spill" }, To: [{ Email: to }], Subject: subject, Text: text }
        : { from: process.env.SPILL_EMAIL_FROM, to, subject, text };
      const mailpitHost = process.env.SPILL_MAILPIT_HOST === "mailpit" ? "mailpit" : "127.0.0.1";
      const response = await fetch(local ? `http://${mailpitHost}:8025/api/v1/send` : "https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify(content),
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) console.error("Spill account email provider returned status", response.status);
    } catch {
      console.error("Spill account email delivery failed.");
    }
  });
}

function createAuth() {
  const baseURL = process.env.BETTER_AUTH_URL;
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!baseURL || !secret || secret.length < 32) throw new Error("Set BETTER_AUTH_URL and a strong BETTER_AUTH_SECRET.");
  const emailEnabled = hasAuthEmail();
  if (process.env.VERCEL_ENV === "production" && !emailEnabled) {
    throw new Error("Production account verification requires RESEND_API_KEY and SPILL_EMAIL_FROM.");
  }
  if (baseURL.trim().startsWith("https://") && !emailEnabled && process.env.VERCEL_ENV !== "production") {
    console.warn("Spill is running over HTTPS without configured email delivery (RESEND_API_KEY / SPILL_EMAIL_FROM).");
  }
  const allowedHosts = localAuthHosts(baseURL);
  const ipHeader = process.env.SPILL_IP_HEADER?.trim();
  const trustedProxies = (process.env.SPILL_TRUSTED_PROXIES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return betterAuth({
    appName: "Spill",
    baseURL: allowedHosts.length ? { allowedHosts, protocol: "http" } : appBasePath ? new URL(baseURL).origin : baseURL.trim(),
    basePath: appPath("/api/auth"),
    secret,
    database: getDatabase().authDatabase,
    databaseHooks: {
      session: { create: { before: async (session) => {
        if (await restrictedAccount(session.userId)) {
          throw new APIError("FORBIDDEN", { code: "ACCOUNT_RESTRICTED", message: "This account is suspended." });
        }
      } } },
      user: {
        create: { before: async (user) => {
          if (!isAllowedEmailDomain(user.email, allowedEmailDomains())) {
            throw new APIError("BAD_REQUEST", { code: "CAMPUS_EMAIL_REQUIRED", message: "Use an approved campus email address." });
          }
          const name = user.name.trim().toLowerCase();
          if (!/^[a-z0-9._-]{3,30}$/.test(name) || name === "anonymous") {
            throw new APIError("BAD_REQUEST", { message: "Choose a pseudonym from 3 to 30 characters." });
          }
          return { data: { ...user, name } };
        } },
        update: { before: async (user) => {
          if (user.name !== undefined) throw new APIError("BAD_REQUEST", { message: "This pseudonym is fixed." });
          if (user.email !== undefined && !isAllowedEmailDomain(user.email, allowedEmailDomains())) {
            throw new APIError("BAD_REQUEST", { code: "CAMPUS_EMAIL_REQUIRED", message: "Use an approved campus email address." });
          }
        } },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      autoSignIn: !emailEnabled,
      requireEmailVerification: emailEnabled,
      revokeSessionsOnPasswordReset: true,
      ...(emailEnabled && {
        sendResetPassword: async ({ user, url }) => {
          sendAccountEmail(user.email, "Reset your Spill password", `Choose a new password for Spill: ${url}`);
        },
      }),
    },
    ...(emailEnabled && {
      emailVerification: {
        sendOnSignUp: true,
        sendOnSignIn: true,
        autoSignInAfterVerification: true,
        sendVerificationEmail: async ({ user, url }) => {
          sendAccountEmail(user.email, "Verify your Spill email", `Verify your email address for Spill: ${url}`);
        },
      },
    }),
    advanced: {
      ...(appBasePath && {
        cookiePrefix: "spill",
        defaultCookieAttributes: { path: appBasePath },
      }),
      ...(ipHeader || trustedProxies.length ? {
        ipAddress: {
          ...(ipHeader ? { ipAddressHeaders: [ipHeader] } : {}),
          ...(trustedProxies.length ? { trustedProxies } : {}),
        },
      } : {}),
    },
    rateLimit: { enabled: true, storage: "database" },
  });
}

const globalForAuth = globalThis as typeof globalThis & {
  __spillAuth?: ReturnType<typeof createAuth>;
  __spillAuthUrl?: string;
};

export function getAuth() {
  const url = process.env.BETTER_AUTH_URL ?? "";
  if (!globalForAuth.__spillAuth || globalForAuth.__spillAuthUrl !== url) {
    globalForAuth.__spillAuth = createAuth();
    globalForAuth.__spillAuthUrl = url;
  }
  return globalForAuth.__spillAuth;
}
