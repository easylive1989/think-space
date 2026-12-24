import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** Compares fixed-length digests so neither content nor length leaks through timing. */
export function checkPassword(input: string, expected: string): boolean {
  return timingSafeEqual(digest(input), digest(expected));
}
