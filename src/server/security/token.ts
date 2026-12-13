import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function newSecretToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest();
}

export function tokenMatches(hash: Buffer | Uint8Array, token: string) {
  const next = hashToken(token);
  const left = Buffer.from(hash);
  if (left.length !== next.length) return false;
  return timingSafeEqual(left, next);
}
