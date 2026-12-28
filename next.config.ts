import type { NextConfig } from "next";

function connectSrc() {
  const sources = ["'self'", "https://*.r2.cloudflarestorage.com"];
  const endpoint = process.env.PETLENS_S3_ENDPOINT?.trim();
  if (endpoint) {
    try {
      sources.push(new URL(endpoint).origin);
    } catch {
      // Ignore an invalid optional endpoint. Production still requires the R2 names.
    }
  }
  return `connect-src ${sources.join(" ")}`;
}

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    const headers = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Frame-Options", value: "DENY" },
      {
        key: "Content-Security-Policy",
        value: [
          "default-src 'self'",
          "img-src 'self' data:",
          "style-src 'self' 'unsafe-inline'",
          process.env.NODE_ENV === "production" ? "script-src 'self' 'unsafe-inline'" : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
          connectSrc(),
          "frame-ancestors 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join("; "),
      },
    ];
    if (process.env.PETLENS_ENV === "production" || process.env.NODE_ENV === "production") {
      headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
    }
    return [
      {
        source: "/:path*",
        headers,
      },
    ];
  },
  devIndicators: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
