import { NextResponse } from "next/server";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** State-changing requests must come from this site. */
export function originAllowed(request: Request) {
  const origin = request.headers.get("origin");
  const host = requestHost(request) ?? new URL(request.url).host;
  if (!host) return false;
  if (origin && origin !== "null") {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
  // Browsers send Origin: null on same-site form posts when Referrer-Policy is no-referrer.
  return request.headers.get("sec-fetch-site") === "same-origin";
}

export function requestHost(request: Request) {
  const host = process.env.PETLENS_TRUST_PROXY === "1" ? request.headers.get("x-forwarded-host") ?? request.headers.get("host") : request.headers.get("host");
  return host?.split(",")[0]?.trim() || null;
}

export function publicAppUrl() {
  return process.env.PETLENS_PUBLIC_URL?.trim().replace(/\/$/, "") ?? "";
}

export function publicAppPath(path: string) {
  const base = publicAppUrl();
  return base ? `${base}${path.startsWith("/") ? path : `/${path}`}` : path;
}

export function redirectTo(request: Request, path: string) {
  const host = requestHost(request) ?? new URL(request.url).host;
  const proto = process.env.PETLENS_TRUST_PROXY === "1" ? request.headers.get("x-forwarded-proto") ?? "https" : new URL(request.url).protocol.replace(":", "");
  return NextResponse.redirect(`${proto}://${host}${path}`, 303);
}
