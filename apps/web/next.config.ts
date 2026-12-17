import type { NextConfig } from "next";
import { resolve } from "node:path";

const isDev = process.env.NODE_ENV !== "production";
const isHttpsBuild = Boolean(process.env.BETTER_AUTH_URL?.trim().startsWith("https://"));
const basePath = process.env.NEXT_PUBLIC_SPILL_BASE_PATH || "";
const standalone = process.env.SPILL_STANDALONE === "1";

function buildCsp(upgradeInsecureRequests: boolean) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(upgradeInsecureRequests ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

const nextConfig: NextConfig = {
  basePath,
  skipTrailingSlashRedirect: Boolean(basePath),
  ...(standalone && {
    output: "standalone",
    outputFileTracingRoot: resolve(__dirname, "../.."),
    serverExternalPackages: ["mysql2"],
  }),
  poweredByHeader: false,
  reactStrictMode: true,
  allowedDevOrigins: ["127.0.0.1"],
  outputFileTracingIncludes: { "/api/community": ["../../docs/ai-moderation.md"] },
  logging: {
    incomingRequests: { ignore: [/\/api\/auth\/verify-email/, /\/api\/auth\/reset-password/, /\/reset-password(?:[/?]|$)/] },
  },
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  async headers() {
    const baseHeaders = [
      { key: "Content-Security-Policy", value: buildCsp(isHttpsBuild) },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "X-DNS-Prefetch-Control", value: "off" },
      ...(isHttpsBuild && !basePath
        ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
        : []),
    ];

    return [
      {
        source: "/(.*)",
        headers: baseHeaders,
      },
      ...(isHttpsBuild
        ? []
        : [
            {
              source: "/(.*)",
              has: [{ type: "header" as const, key: "x-forwarded-proto", value: "https" }],
              headers: [
                { key: "Content-Security-Policy", value: buildCsp(true) },
                ...(!basePath ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
              ],
            },
          ]),
    ];
  },
};

export default nextConfig;
