const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** State-changing requests must send an Origin that matches the Host header. */
export function originAllowed(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return SAFE_METHODS.has(request.method.toUpperCase());
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
