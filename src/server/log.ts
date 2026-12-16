export function redactSecrets(value: string) {
  return value
    .replace(/postgres(?:ql)?:\/\/[^"\\\s]+/gi, "postgres://[redacted]")
    .replace(/GOCSPX-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/g, "Bearer [redacted]")
    .replace(/1\/\/[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/ya29\.[A-Za-z0-9._-]+/g, "[redacted]");
}

export function log(level: "info" | "error", message: string, fields: Record<string, unknown> = {}) {
  const line = redactSecrets(JSON.stringify({ time: new Date().toISOString(), level, message, ...fields }));
  if (level === "error") console.error(line);
  else console.log(line);
}
