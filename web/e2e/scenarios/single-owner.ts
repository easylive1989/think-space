import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { Page } from "playwright-core";
import type { Harness, HarnessOptions } from "../harness";
import { equal, eventually, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { keepAiKeys } from "../fixtures";
import { FAKE_OPENAI_KEY } from "../fake-openai";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { makePdf } from "../book-fixtures";

const isOwner = (page: Page) => page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).owner as boolean);
const OWNER = "owner@example.com";

/**
 * 一人一個容器 (docs/superpowers/specs/2026-12-09-single-owner-design.md): a site whose owner is OWNER_EMAIL, with no
 * password, and a disk quota (QUOTA_BYTES). The first verified Google account with that email becomes the owner and
 * nobody else ever does; with no password Google cannot be unlinked; past the quota uploads are refused and typing goes on.
 */
// the site run.ts starts for this scenario: no password, its owner is OWNER_EMAIL, and a quota of about a kilobyte (the
// empty database alone is past it, so every upload is refused)
export const harness: HarnessOptions = { password: false, env: { OWNER_EMAIL: OWNER, QUOTA_BYTES: "1024" } };

export async function run(h: Harness) {
  await signingIn(h);
}

async function signingIn(h: Harness) {
  const google = h.google!;
  const withGoogle = async (page: Page) => {
    await page.goto(`${h.baseUrl}/login`);
    await page.getByRole("button", { name: "用 Google 登入" }).click();
  };

  // 6. the login page is Google alone, and no password signs anyone in: the same 401 whatever is sent
  const first = await h.newPage();
  await first.goto(`${h.baseUrl}/login`);
  await visible(first.getByRole("button", { name: "用 Google 登入" }));
  equal(await first.getByLabel("密碼").count(), 0, "no password field");
  const tries = await first.evaluate(async (passwords) => Promise.all(passwords.map(async (password) => {
    const res = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
    return [res.status, await res.text()];
  })), ["e2e-password-123", "", "x".repeat(40)]);
  equal(tries, tries.map(() => [401, JSON.stringify({ error: "invalid_password" })]), "no password signs in");
  equal(await isOwner(first), false, "nobody signed in");

  // 4. before anyone is the owner, another email is refused, and does not become the owner
  google.as = { sub: "google-stranger", email: "stranger@example.com" };
  await withGoogle(first);
  await first.waitForURL(/\/login\?error=not_invited$/);
  await visible(first.getByText("這個 Google 帳號不是這個網站的擁有者"));
  equal(await first.getByText("請先用密碼登入").count(), 0, "no word of a password the site does not have");
  equal(await isOwner(first), false, "another email");

  // 5. the right email, which Google has not verified: refused
  google.as = { sub: "google-unverified", email: OWNER, emailVerified: false };
  await withGoogle(first);
  await first.waitForURL(/\/login\?error=not_invited$/);
  equal(await isOwner(first), false, "an email Google has not verified");

  // 1. the owner's email (however it is cased) becomes the owner, the first time
  google.as = { sub: "google-owner", email: "Owner@Example.com", name: "Owner" };
  await withGoogle(first);
  await first.waitForURL(`${h.baseUrl}/inbox`);
  await eventually(() => isOwner(first), true, "OWNER_EMAIL is the owner");

  // 7. with no password, Google is the only way in: 帳號頁 shows it and has no 解除連結, and the API refuses
  await first.goto(`${h.baseUrl}/settings/account`);
  const signIn = first.getByRole("region", { name: "Google 登入" });
  await visible(signIn.getByText(OWNER));
  equal(await first.getByRole("button", { name: "解除連結" }).count(), 0, "no 解除連結 without a password");
  equal(await first.getByRole("heading", { name: "管理帳號" }).count(), 0, "no 管理帳號");
  const unlink = await first.evaluate(async () => {
    const res = await fetch("/api/auth/google", { method: "DELETE" });
    return [res.status, await res.text()];
  });
  equal(unlink, [409, JSON.stringify({ error: "cannot_unlink" })], "the API does not unlink either");
  // nor is another Google account put in its place (that could not be undone)
  equal(await first.getByRole("button", { name: "連結 Google 帳號" }).count(), 0, "no 連結 Google 帳號");
  const relink = await first.evaluate(async () => {
    const res = await fetch("/api/auth/google/link", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return [res.status, await res.text()];
  });
  equal(relink, [409, JSON.stringify({ error: "google_only" })], "the API links no other Google account");

  // 8. the quota: 空間 says it, an upload past it says 空間已滿, typing goes on
  await visible(first.getByRole("region", { name: "空間" }).getByText("上限 1 KB", { exact: false }));
  await visible(first.getByRole("region", { name: "空間" }).getByText("請聯絡架這個網站的人", { exact: false }));
  await quota(h, first);

  // 2. signed out, the same Google account signs in again
  await first.goto(`${h.baseUrl}/settings/account`);
  await first.getByRole("button", { name: "登出", exact: true }).click();
  await first.waitForURL(`${h.baseUrl}/`);
  equal(await isOwner(first), false, "signed out");
  google.as = { sub: "google-owner", email: OWNER };
  const again = await h.newPage();
  await withGoogle(again);
  await again.waitForURL(`${h.baseUrl}/inbox`);
  await eventually(() => isOwner(again), true, "the owner signs in again");

  // 3. once there is an owner, nobody else: not another email, nor the same email on another Google account
  for (const [what, as] of [
    ["another email", { sub: "google-stranger", email: "stranger@example.com" }],
    ["the owner's email on another Google account", { sub: "google-imposter", email: OWNER }],
  ] as const) {
    google.as = as;
    const other = await h.newPage();
    await withGoogle(other);
    await other.waitForURL(/\/login\?error=not_invited$/);
    await visible(other.getByText("這個 Google 帳號不是這個網站的擁有者"));
    equal(await isOwner(other), false, what);
    await other.context().close();
  }
}

/** past QUOTA_BYTES: no picture, no AI picture, no attachment, no 互動頁; a note is still written */
async function quota(h: Harness, page: Page) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-single-owner-"));
  const png = join(dir, "photo.png");
  writeFileSync(png, await sharp({ create: { width: 64, height: 48, channels: 3, background: "#48c" } }).png().toBuffer());
  await addImage(page, h.baseUrl, png);
  await visible(page.getByRole("alert").getByText("空間已滿", { exact: false }));
  equal(await page.locator(".article-body-editing .ProseMirror img").count(), 0, "no image past the quota");
  // nor a picture of AI's (drawn by 生圖 or written as an SVG): 空間已滿, and no picture model is even asked
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY, openai: FAKE_OPENAI_KEY });
  const article = await page.evaluate(async () => (await (await fetch("/api/articles", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "想要一張圖", body: "第一段" }),
  })).json()).id as string);
  await page.goto(`${h.baseUrl}/read/${article}`);
  const dialog = aiDialog(page);
  const ai = dialog.dialog;
  const drawnBefore = h.openai.images.length;
  await dialog.say(`畫圖 工具：${JSON.stringify([
    { name: "generate_image", input: { prompt: "一隻貓" } },
    { name: "draw_svg", input: { svg: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><rect width='10' height='10'/></svg>" } },
  ])}`);
  await eventually(() => ai.locator(".ask-steps li.failed", { hasText: "空間已滿" }).count(), 2, "both pictures refused: 空間已滿");
  equal(h.openai.images.length, drawnBefore, "no picture asked past the quota");
  // nor a file attached to AI: nothing is sent
  const asked = h.claude.requests.length;
  const dot = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#2a4fd0" } }).png().toBuffer();
  await ai.getByLabel("選擇要附的檔案").setInputFiles([{ name: "點.png", mimeType: "image/png", buffer: dot }]);
  await dialog.box.fill("只回答 看圖");
  // Enter sends nothing while the message before still runs or the file is still read: 送出 can be pressed after both
  await eventually(() => ai.getByRole("button", { name: "送出", exact: true }).and(page.locator(":enabled")).count(), 1, "ready to send");
  await dialog.box.press("Enter");
  await visible(ai.getByText("空間已滿，附件存不下", { exact: false }));
  equal(h.claude.requests.length, asked, "nothing asked with a file past the quota");
  // nor a 互動頁
  const pageUpload = await page.evaluate(async () => {
    const res = await fetch("/api/pages", { method: "POST", headers: { "content-type": "text/html" }, body: "<!doctype html><title>圖表</title><p>圖表</p>" });
    return [res.status, (await res.json()).error];
  });
  equal(pageUpload, [413, "quota_exceeded"], "no 互動頁 past the quota");
  // nor a PDF put into 文件 from the tree (2026-12-05): 空間已滿, and no article made
  await page.goto(`${h.baseUrl}/read`);
  const tree = page.locator(".reader-tree");
  await visible(tree.getByRole("button", { name: "新增" }));
  const picker = page.waitForEvent("filechooser");
  await tree.getByRole("button", { name: "新增" }).click();
  await page.getByRole("menuitem", { name: "上傳 PDF 或 HTML…" }).click();
  await (await picker).setFiles([{ name: "講義.pdf", mimeType: "application/pdf", buffer: makePdf({ pages: 2, title: "滿了的講義" }) }]);
  await visible(page.getByText("空間已滿", { exact: false }).first());
  equal((await page.evaluate(async () => (await (await fetch("/api/articles")).json()) as { title: string }[]))
    .some((a) => a.title === "滿了的講義" || a.title === "講義"), false, "no PDF article past the quota");
  // typing goes on: the note is written and changed
  const typed = await page.evaluate(async (id) => {
    const res = await fetch(`/api/articles/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ base: 1, body: "第一段\n\n第二段" }) });
    return [res.status, (await (await fetch(`/api/articles/${id}`)).json()).body];
  }, article);
  equal(typed, [200, "第一段\n\n第二段"], "typing is not held back by the quota");
}

/** a new note with a picture put in it, as the owner does: left in the editor */
async function addImage(page: Page, site: string, png: string) {
  const article = await page.evaluate(async () => (await (await fetch("/api/articles", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "有圖的筆記", body: "第一段" }),
  })).json()).id as string);
  await page.goto(`${site}/read/${article}`);
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  await visible(page.getByRole("textbox", { name: "標題" }));
  await page.locator(".article-body-editing .ProseMirror").click();
  await page.locator('input[aria-label="上傳圖片或影片"]').setInputFiles(png);
}
