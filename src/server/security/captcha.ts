/** Provider-independent abuse check. No provider is selected until PETLENS_CAPTCHA_PROVIDER is set. */
export async function captchaAllows(token: string | undefined, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch) {
  const provider = env.PETLENS_CAPTCHA_PROVIDER?.trim();
  if (!provider) return { ok: true as const, configured: false };
  const secret = env.PETLENS_CAPTCHA_SECRET?.trim();
  if (!secret || !token) return { ok: false as const, configured: true };
  if (provider === "turnstile") {
    const body = new URLSearchParams({ secret, response: token });
    const response = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const payload = (await response.json().catch(() => null)) as { success?: boolean } | null;
    return { ok: payload?.success === true, configured: true };
  }
  return { ok: false as const, configured: true };
}
