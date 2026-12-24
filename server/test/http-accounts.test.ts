import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { makeApp, login, PASSWORD } from "./helpers";
import { createSessionToken } from "../src/auth/session";

const SECRET = "z".repeat(32);
const me = async (app: any, cookie: string) => (await (await app.request("/api/auth/me", { headers: { cookie } })).json()).owner;
const attempt = (app: any, password: string) => app.request("/api/auth/login", {
  method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" }, body: JSON.stringify({ password }),
});

describe("多帳號: one app per account", () => {
  it("the primary account's login is a token for the primary account", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    expect(cookie.split("=")[1]!.split(".")[2]).toBe("primary");
    expect(await me(app, cookie)).toBe(true);
  });

  it("the primary account still takes a login from before accounts", async () => {
    const { app } = makeApp();
    // a cookie as the server made them before accounts: <expiresAt>.<epoch>.<signature>
    const fresh = await login(app);
    const [exp, epoch] = fresh.split("=")[1]!.split(".");
    const legacy = `ts_session=${exp}.${epoch}.${createHmac("sha256", SECRET).update(`${exp}.${epoch}`).digest("base64url")}`;
    expect(await me(app, legacy)).toBe(true);
  });

  it("another account takes no password and no login made for another account", async () => {
    const primary = makeApp();
    const bob = makeApp({ account: { id: "bob", primary: false } });
    expect((await attempt(bob.app, PASSWORD)).status).toBe(401);
    const paul = await login(primary.app);
    expect(await me(bob.app, paul)).toBe(false);
    // the same epoch does not make it good: the token names its account
    const epoch = Number(paul.split("=")[1]!.split(".")[1]);
    const forPrimary = `ts_session=${createSessionToken(SECRET, 1000, 60_000, epoch, "primary")}`;
    expect(await me(bob.app, forPrimary)).toBe(false);
    // and a login from before accounts is the primary account's alone
    const [exp] = paul.split("=")[1]!.split(".");
    const legacy = `ts_session=${exp}.${epoch}.${createHmac("sha256", SECRET).update(`${exp}.${epoch}`).digest("base64url")}`;
    expect(await me(bob.app, legacy)).toBe(false);
  });
});
