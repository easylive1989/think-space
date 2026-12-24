import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Sessions are stateless (nothing is stored per login), so the only way to end them all is to move to the next
 * epoch: a token carries the epoch it was made in and is good only while that is the current one.
 */
export interface SessionEpochs {
  current(): number;
  /** moves to the next epoch, ending every session made so far */
  next(): number;
}

const sign = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("base64url");

/**
 * `<expiresAt>.<epoch>.<account>.<base64url(HMAC-SHA256(secret, "<expiresAt>.<epoch>.<account>"))>`: good for that
 * account only (多帳號: each account has its own host and database), at the epoch of that account's database
 */
export function createSessionToken(secret: string, nowMs: number, ttlMs: number, epoch: number, account: string): string {
  const expiresAt = nowMs + ttlMs;
  return `${expiresAt}.${epoch}.${account}.${sign(secret, `${expiresAt}.${epoch}.${account}`)}`;
}

/**
 * Whether the token lets its holder in as the owner of this account. opts.legacy also takes the tokens made before
 * accounts, `<expiresAt>.<epoch>.<signature>`: only the primary account (Paul's, the one there was) should.
 */
export function verifySessionToken(
  token: string | undefined, secret: string, nowMs: number, epoch: number, account: string, opts: { legacy?: boolean } = {},
): boolean {
  if (!token) return false;
  const parts = token.split(".");
  let expRaw: string, epochRaw: string, payload: string, sig: string;
  if (parts.length === 4) {
    const [e, ep, acc, s] = parts as [string, string, string, string];
    if (acc !== account) return false;
    [expRaw, epochRaw, sig] = [e, ep, s];
    payload = `${e}.${ep}.${acc}`;
  } else if (parts.length === 3 && opts.legacy) {
    const [e, ep, s] = parts as [string, string, string];
    [expRaw, epochRaw, sig] = [e, ep, s];
    payload = `${e}.${ep}`;
  } else {
    return false;
  }
  if (!/^\d+$/.test(expRaw) || !/^\d+$/.test(epochRaw)) return false;
  const expected = Buffer.from(sign(secret, payload));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  return Number(epochRaw) === epoch && nowMs < Number(expRaw);
}
