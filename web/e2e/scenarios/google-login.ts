import type { Page } from "playwright-core";
import { startHarness, type Harness } from "../harness";
import { equal, eventually, nextDialog, visible } from "../assert";

const isOwner = (page: Page) => page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).owner as boolean);

/**
 * 多帳號 Task 2 (docs/superpowers/specs/2026-11-13-multi-account-design.md): Google 登入, with a fake Google. Paul
 * links his Google account on 帳號頁 and signs in with it; nobody else's Google account gets in; the one-time code
 * that ends a sign-in is no good in another browser; and without Google configured, the login page is the password as before.
 */
export async function run(h: Harness) {
  const google = h.google!;

  // 1. signed in with the password, Paul links his Google account; signed out, Google signs him back in
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/settings/account`);
  google.as = { sub: "google-paul", email: "Paul@Example.com", name: "Paul" };
  await page.getByRole("button", { name: "連結 Google 帳號" }).click();
  await visible(page.getByText("已經連結 Google 帳號"));
  await visible(page.getByText("paul@example.com"));
  equal(new URL(page.url()).pathname + new URL(page.url()).search, "/settings/account", "設定 › 帳號 says the result once");

  await page.getByRole("button", { name: "登出", exact: true }).click();
  await page.waitForURL(`${h.baseUrl}/`);
  equal(await isOwner(page), false, "signed out");
  await page.goto(`${h.baseUrl}/login`);
  const handoff = page.waitForRequest((r) => r.url().includes("/api/auth/handoff"));
  await page.getByRole("button", { name: "用 Google 登入" }).click();
  const handoffUrl = (await handoff).url();
  await page.waitForURL(`${h.baseUrl}/inbox`);
  await eventually(() => isOwner(page), true, "signed in with Google");

  // 4. the link that ended that sign-in, opened in another browser (one that did not start it, and after its code was
  // used), signs nobody in; nor does a made-up code
  for (const url of [handoffUrl, `${h.baseUrl}/api/auth/handoff?code=made-up`]) {
    const other = await h.newPage();
    await other.goto(url);
    await other.waitForURL(/\/login\?error=expired$/);
    await visible(other.getByText("登入連結已經失效"));
    equal(await isOwner(other), false, `no sign-in with ${url}`);
    await other.context().close();
  }

  // 2. unlinked, the same Google account no longer gets in
  await page.goto(`${h.baseUrl}/settings/account`);
  const asked = nextDialog(page);
  await page.getByRole("button", { name: "解除連結" }).click();
  equal(await asked, "confirm", "unlinking is confirmed first");
  await visible(page.getByRole("button", { name: "連結 Google 帳號" }));
  const after = await h.newPage();
  await after.goto(`${h.baseUrl}/login`);
  await after.getByRole("button", { name: "用 Google 登入" }).click();
  await after.waitForURL(/\/login\?error=not_invited$/);
  // (as any Google account that is no account's: the same way through)
  await visible(after.getByText("這個 Google 帳號不是這個網站的擁有者"));
  equal(await isOwner(after), false, "an unlinked Google account");

  // 5. a sign-in for a host no account has: 400, and the browser is sent nowhere
  const refused = await after.request.get(`${h.baseUrl}/api/auth/google/start?host=evil.example`, { maxRedirects: 0 });
  equal(refused.status(), 400, "a start for a host no account has");
  equal(refused.headers().location, undefined, "no redirect");

  // 6. without Google set up, the login page is the password as before
  const plain = await startHarness({ google: false });
  try {
    const login = await plain.newPage();
    await login.goto(`${plain.baseUrl}/login`);
    await visible(login.getByLabel("密碼"));
    equal(await login.getByRole("button", { name: "用 Google 登入" }).count(), 0, "no Google button");
    await login.getByLabel("密碼").fill(plain.password);
    await login.getByRole("button", { name: "登入" }).click();
    await login.waitForURL(`${plain.baseUrl}/inbox`);
    await eventually(() => isOwner(login), true, "the password signs in");
  } finally {
    await plain.close();
  }
}
