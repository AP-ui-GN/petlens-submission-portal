/**
 * The client address is "direct" unless PETLENS_TRUST_PROXY=1.
 * When the proxy is trusted, the first X-Forwarded-For hop is the client.
 * The header is ignored otherwise so a caller cannot pick their own limit bucket.
 */
export function clientIp(request: Request) {
  if (process.env.PETLENS_TRUST_PROXY === "1") {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded;
  }
  return "direct";
}
