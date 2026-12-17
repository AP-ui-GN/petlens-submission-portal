import { NextResponse } from "next/server";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** State-changing requests must send an Origin that matches the Host header. */
export function originAllowed(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return SAFE_METHODS.has(request.method.toUpperCase());
  const host = requestHost(request);
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function requestHost(request: Request) {
  const host = process.env.PETLENS_TRUST_PROXY === "1" ? request.headers.get("x-forwarded-host") ?? request.headers.get("host") : request.headers.get("host");
  return host?.split(",")[0]?.trim() || null;
}

export function redirectTo(request: Request, path: string) {
  const host = requestHost(request) ?? new URL(request.url).host;
  const proto = process.env.PETLENS_TRUST_PROXY === "1" ? request.headers.get("x-forwarded-proto") ?? "https" : new URL(request.url).protocol.replace(":", "");
  return NextResponse.redirect(`${proto}://${host}${path}`, 303);
}
