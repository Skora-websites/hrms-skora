import type { NextConfig } from "next";
// Sentry's build wrapper comes from the dedicated /config export in
// @sentry/nextjs v10+. It only activates when SENTRY_DSN is set; the build
// stays identical (no auth token required) otherwise.
import { withSentryConfig } from "@sentry/nextjs/config";
import type { SentryBuildOptions } from "@sentry/nextjs/config";

const securityHeaders = [
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-XSS-Protection",
    value: "1; mode=block",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(self)",
  },
];

const nextConfig: NextConfig = {
  // PDFKit loads its standard-font .afm files via __dirname at runtime.
  // Bundled by webpack, those paths break (ENOENT) and every payslip
  // download 500s - the UI then silently falls back to a .txt statement.
  // Require PDFKit natively from node_modules instead (the production
  // flow installs node_modules on the server), and keep its font data
  // in the output trace for standalone builds.
  serverExternalPackages: ["pdfkit"],
  outputFileTracingIncludes: {
    "/api/hrm/v2/payroll/payslip-pdf": ["./node_modules/pdfkit/**/*"],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/main",
        destination: "/hrms",
        permanent: true,
      },
      {
        source: "/main/:path*",
        destination: "/hrms/:path*",
        permanent: true,
      },
      {
        source: "/ticket",
        destination: "/hrms/tickets",
        permanent: true,
      },
      {
        source: "/ticket/:path*",
        destination: "/hrms/tickets",
        permanent: true,
      },
      {
        source: "/test-portal",
        destination: "/hrms/tests",
        permanent: true,
      },
      {
        source: "/test-portal/:path*",
        destination: "/hrms/tests",
        permanent: true,
      },
      {
        source: "/tests",
        destination: "/hrms/tests",
        permanent: true,
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // Silence the wizard/telemetry prompts in CI.
  silent: true,
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  // Source maps upload is opt-in — only when an auth token is present.
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
});
