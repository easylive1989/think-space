import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { createSessionToken, verifySessionToken } from "../src/auth/session";
import { checkPassword } from "../src/auth/password";
import { createLoginLimiter } from "../src/auth/rate-limit";

const S = "x".repeat(32);

describe("session token", () => {
  it("verifies before expiry and rejects after", () => {
    const tok = createSessionToken(S, 0, 1000, 0, "primary");
    expect(verifySessionToken(tok, S, 999, 0, "primary")).toBe(true);
    expect(verifySessionToken(tok, S, 1000, 0, "primary")).toBe(false);
  });
  it("is only good for the epoch it was made in: 登出所有裝置 moves to the next", () => {
    const tok = createSessionToken(S, 0, 1000, 3, "primary");
    expect(verifySessionToken(tok, S, 0, 3, "primary")).toBe(true);
    expect(verifySessionToken(tok, S, 0, 4, "primary")).toBe(false);
    expect(verifySessionToken(tok, S, 0, 2, "primary")).toBe(false);
    const [exp, , account, sig] = tok.split(".");
    expect(verifySessionToken(`${exp}.4.${account}.${sig}`, S, 0, 4, "primary")).toBe(false);
  });
  it("is only good for the account it was made for, even at the same epoch", () => {
    const tok = createSessionToken(S, 0, 1000, 3, "bob");
    expect(tok.split(".")[2]).toBe("bob");
    expect(verifySessionToken(tok, S, 0, 3, "bob")).toBe(true);
    expect(verifySessionToken(tok, S, 0, 3, "primary")).toBe(false);
    expect(verifySessionToken(tok, S, 0, 3, "alice")).toBe(false);
    const [exp, epoch, , sig] = tok.split(".");
    expect(verifySessionToken(`${exp}.${epoch}.alice.${sig}`, S, 0, 3, "alice")).toBe(false);
  });
  it("takes a token from before accounts (no account in it) for the primary account only, when asked to", () => {
    const tok = createSessionToken(S, 0, 1000, 3, "primary");
    const [exp, epoch] = tok.split(".");
    const legacy = `${exp}.${epoch}.${createHmac("sha256", S).update(`${exp}.${epoch}`).digest("base64url")}`;
    expect(verifySessionToken(legacy, S, 0, 3, "primary", { legacy: true })).toBe(true);
    expect(verifySessionToken(legacy, S, 0, 3, "primary")).toBe(false);
    expect(verifySessionToken(legacy, S, 0, 4, "primary", { legacy: true })).toBe(false);
    expect(verifySessionToken(legacy, S, 1000, 3, "primary", { legacy: true })).toBe(false);
  });
  it("rejects tampering, wrong secret and malformed input", () => {
    const tok = createSessionToken(S, 0, 1000, 0, "primary");
    const [exp, epoch, account, sig] = tok.split(".");
    expect(verifySessionToken(`${Number(exp) + 1}.${epoch}.${account}.${sig}`, S, 0, 0, "primary")).toBe(false);
    expect(verifySessionToken(tok, "y".repeat(32), 0, 0, "primary")).toBe(false);
    for (const bad of [undefined, "", "abc", "1.2.3", "1.2.3.4", ".", "NaN.abc", `${exp}.${sig}`, `${exp}.x.${account}.${sig}`,
      `${exp}.0.${account}.${sig}.`, `${exp}.0..${sig}`]) {
      expect(verifySessionToken(bad, S, 0, 0, "primary", { legacy: true })).toBe(false);
    }
  });
});

describe("checkPassword", () => {
  it("matches only the exact password", () => {
    expect(checkPassword("correct horse", "correct horse")).toBe(true);
    expect(checkPassword("correct hors", "correct horse")).toBe(false);
    expect(checkPassword("", "correct horse")).toBe(false);
  });
});

describe("login limiter", () => {
  it("blocks after 5 failures within a minute and recovers after the window", () => {
    let t = 0;
    const l = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 4; i++) l.recordFailure("ip");
    expect(l.isBlocked("ip")).toBe(false);
    l.recordFailure("ip");
    expect(l.isBlocked("ip")).toBe(true);
    expect(l.isBlocked("other")).toBe(false);
    t = 60_000;
    expect(l.isBlocked("ip")).toBe(false);
  });
  it("forgets addresses whose window has passed, even if they never come back", () => {
    let t = 0;
    const l = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 5000; i++) l.recordFailure(`10.0.${i >> 8}.${i & 255}`);
    t = 61_000;
    l.recordFailure("fresh");
    expect(l.size()).toBe(1);
  });
  it("stays bounded under a burst of distinct addresses within one window", () => {
    const l = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now: () => 0, maxEntries: 1000 });
    for (let i = 0; i < 5000; i++) l.recordFailure(`k${i}`);
    expect(l.size()).toBeLessThanOrEqual(1000);
    // the newest addresses are the ones still counted
    for (let i = 0; i < 4; i++) l.recordFailure("k4999");
    expect(l.isBlocked("k4999")).toBe(true);
  });
  it("reset clears failures", () => {
    const l = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now: () => 0 });
    for (let i = 0; i < 5; i++) l.recordFailure("ip");
    l.reset("ip");
    expect(l.isBlocked("ip")).toBe(false);
  });
});
