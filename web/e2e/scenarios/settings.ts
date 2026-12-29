import { equal, eventually, gone, visible, sayYes } from "../assert";
import { aiDialog } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";
import { siteVersion } from "../../vite-version";
import { versionLabel } from "../../src/shell/version";

const SHOTS = process.env.E2E_SHOTS;

/** an article's and AI's (問 AI's dialog) text sizes are chosen on 設定 › 閱讀 and kept on this device; 帳號 is in 設定 too */
export async function run(h: Harness) {
  const res = await h.api("/api/articles", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "字級", body: "## 小標\n\n讀書是為了思考。" }),
  });
  const { id } = (await res.json()) as { id: string };

  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read/${id}`);
  await visible(page.getByRole("heading", { name: "字級", level: 1 }));
  const size = (sel: string) => page.locator(`.article-body ${sel}`).evaluate((el) => getComputedStyle(el).fontSize);
  equal(await size("p"), "16px", "text starts at 16px");
  equal(await size("h2"), "22px", "a heading as before");

  // its size is chosen on 設定 › 閱讀
  await page.goto(`${h.baseUrl}/settings`);
  await page.getByRole("navigation", { name: "設定的分類" }).getByRole("link", { name: "閱讀" }).click();
  await page.waitForURL(`${h.baseUrl}/settings/reading`);
  const article = page.getByRole("group", { name: "文章字級" });
  await visible(article.getByText("100%"));
  await article.getByRole("button", { name: "放大字級" }).click();
  await article.getByRole("button", { name: "放大字級" }).click();
  await visible(article.getByText("120%"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings-desktop.png` });
  await page.goto(`${h.baseUrl}/read/${id}`);
  await visible(page.getByRole("heading", { name: "字級", level: 1 }));
  equal(await size("p"), "19.2px", "120% of 16px");
  equal(await size("h2"), "26.4px", "the heading grows with it");

  // AI's conversation (問 AI's dialog) has its own size, on the same page
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  const talk = () => page.locator("dialog.ask-dialog .ask-empty > p").first().evaluate((el) => getComputedStyle(el).fontSize);
  await page.goto(`${h.baseUrl}/read/${id}`);
  await aiDialog(page).open();
  equal(await talk(), "14px", "AI starts at 14px");
  await page.goto(`${h.baseUrl}/settings/reading`);
  const agent = page.getByRole("group", { name: "AI 對話字級" });
  await visible(agent.getByText("100%"));
  for (let i = 0; i < 4; i++) await agent.getByRole("button", { name: "放大字級" }).click();
  const chosen = await agent.locator("span").textContent();
  await page.goto(`${h.baseUrl}/read/${id}`);
  await aiDialog(page).open();
  equal(await talk(), `${(14 * parseInt(chosen!)) / 100}px`, "AI grows to the size chosen");
  await aiDialog(page).close();
  equal(await size("p"), "19.2px", "the article's own size is apart");

  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${id}`);
  await visible(phone.getByRole("heading", { name: "字級", level: 1 }));
  await phone.locator(".site-header").getByRole("link", { name: /^設定/ }).click();
  await phone.getByRole("navigation", { name: "設定的分類" }).getByRole("link", { name: "閱讀" }).click();
  await visible(phone.getByRole("group", { name: "文章字級" }));
  await visible(phone.getByRole("link", { name: "設定", exact: true }));
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/settings-phone.png` });
  // the phone's list of parts ends with the same version line
  await phone.getByRole("link", { name: "設定", exact: true }).click();
  await phone.waitForURL(`${h.baseUrl}/settings`);
  const phoneVersion = phone.getByRole("navigation", { name: "設定的分類" }).locator(".settings-version");
  await visible(phoneVersion);
  equal(await phoneVersion.textContent(), `版本 ${versionLabel(siteVersion())}`, "the same version on a phone");

  // 帳號, with 登出, is in 設定 (the ribbon's foot has only the gear), and what 設定 shows first on a wide screen
  await page.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: /^設定/ }).click();
  await page.waitForURL(`${h.baseUrl}/settings`);
  await visible(page.getByRole("heading", { name: "帳號", level: 2 }));
  // its parts are the side column on the shell's gray beside the ribbon, as the reading tree and the boards' groups
  const cats = page.getByRole("navigation", { name: "設定的分類" });
  const look = () => cats.evaluate((el) => {
    const css = getComputedStyle(el);
    const shell = getComputedStyle(document.querySelector(".app-ribbon")!).backgroundColor;
    return { position: css.position, left: el.getBoundingClientRect().left, onShell: css.backgroundColor === shell };
  });
  const wide = await look();
  equal(wide.position, "fixed", "the parts stay beside the page");
  equal(wide.left, 64, "right of the ribbon");
  equal(wide.onShell, true, "on the shell's gray");
  equal(await page.locator(".settings-pane").evaluate((el) => el.getBoundingClientRect().left > 64 + 180), true, "the part beside the column");
  await visible(page.getByRole("separator", { name: "調整設定分類欄寬度" }));
  // the version the site was built from, under the licenses and privacy links: the commit's date (Taipei) and short sha
  const version = siteVersion();
  equal(/^\d{4}\.\d{2}\.\d{2}-[0-9a-f]{7,}$/.test(version), true, `the e2e build is a commit (${version})`);
  const shown = cats.locator(".settings-version");
  await visible(shown);
  equal(await shown.textContent(), `版本 ${versionLabel(version)}`, "this build's commit");
  // narrower, the column opens over the page from its own button and closes once a part is chosen
  const view = page.viewportSize()!;
  await page.setViewportSize({ width: 900, height: view.height });
  await cats.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "設定的分類" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings-narrow-open.png` });
  await cats.getByRole("link", { name: "閱讀" }).click();
  await page.waitForURL(`${h.baseUrl}/settings/reading`);
  await cats.waitFor({ state: "hidden" });
  await page.setViewportSize(view);
  // (多帳號 Task 3) an API token made on 設定 › AI 連線與 API token is shown once and lets the CLI in until it is revoked
  await page.goto(`${h.baseUrl}/settings/connections`);
  await page.getByLabel("token 的名稱").fill("CLI");
  await page.getByRole("button", { name: "新增 token" }).click();
  const token = (await page.locator(".account-token-value").textContent())!.trim();
  equal(/^tsk_/.test(token), true, "the token is shown");
  const withToken = (t: string) => fetch(`${h.apiUrl}/api/spaces`, { headers: { authorization: `Bearer ${t}`, "x-forwarded-for": "9.9.9.9" } });
  equal((await withToken(token)).status, 200, "the token lets the CLI in");
  await visible(page.locator(".account-connections li", { hasText: "CLI" }));
  await page.reload();
  // (once the list is back, with the token's row in it)
  await visible(page.locator(".account-connections li", { hasText: "CLI" }).getByText("上次使用"));
  equal(await page.locator(".account-token-value").count(), 0, "shown once");
  sayYes(page);
  await page.locator(".account-connections li", { hasText: "CLI" }).getByRole("button", { name: "撤銷" }).click();
  await gone(page.locator(".account-connections li", { hasText: "CLI" }));
  equal((await withToken(token)).status, 401, "a revoked token");

  // the old address comes here
  await page.goto(`${h.baseUrl}/account`);
  await page.waitForURL(`${h.baseUrl}/settings/account`);
  await visible(page.getByRole("button", { name: "登出", exact: true }));
  // with no QUOTA_BYTES the site has no quota, so 帳號 has no 空間 (a site with a quota is in single-owner)
  await visible(page.getByRole("button", { name: "登出所有裝置" }));
  equal(await page.getByRole("region", { name: "空間" }).count(), 0, "no 空間 on a site with no quota");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/account-desktop.png` });
  // edits typed into an article and never saved are kept on this device: 登出 names them before they go
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("think.articleDraft.")).length);
  await page.goto(`${h.baseUrl}/read/${id}`);
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  await page.getByRole("textbox", { name: "標題" }).fill("字級，還沒存");
  await eventually(drafts, 1, "the edit is kept on this device");
  page.on("dialog", (d) => void d.accept().catch(() => {}));
  await page.goto(`${h.baseUrl}/settings/account`);
  equal(await drafts(), 1, "still there after leaving the article");
  const ask = page.getByRole("dialog", { name: "清掉 1 篇沒存的修改並登出？" });
  await page.getByRole("button", { name: "登出", exact: true }).click();
  await visible(ask.getByText("「字級，還沒存」的修改只留在這台裝置", { exact: false }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/logout-drafts.png` });
  await ask.getByRole("button", { name: "取消" }).click();
  await gone(ask);
  equal(await drafts(), 1, "取消 keeps the edit");
  equal(new URL(page.url()).pathname, "/settings/account", "取消 stays signed in");
  await page.getByRole("button", { name: "登出", exact: true }).click();
  await ask.getByRole("button", { name: "清掉並登出" }).click();
  await page.waitForURL(`${h.baseUrl}/`);
  equal(await drafts(), 0, "the edit left with the sign-out");

  // with nothing unsaved it signs out without a word
  const tidy = await h.newPage({ loggedIn: true });
  await tidy.goto(`${h.baseUrl}/settings/account`);
  await tidy.getByRole("button", { name: "登出", exact: true }).click();
  await tidy.waitForURL(`${h.baseUrl}/`);
}
