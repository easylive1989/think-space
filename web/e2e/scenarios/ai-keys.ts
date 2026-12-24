import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, nextDialog, visible } from "../assert";
import { createSpace, keepAiKeys, vaultContents } from "../fixtures";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_GROQ_KEY } from "../fake-groq";
import { aiDialog } from "../ai-dialog";

const SHOTS = process.env.E2E_SHOTS;
const HINT = `sk-ant-…${FAKE_CLAUDE_KEY.slice(-4)}`;
const panel = (page: Page) => aiDialog(page).dialog;

/** the three features on a browser that has no key: each says so and points at 設定, and nothing is asked of anyone */
async function allSayNoKey(h: Harness, page: Page, ids: { article: string; episode: string; space: string }, what: string) {
  const asked = () => [h.claude.requests.length, h.groq.requests.length, h.openai.requests.length];
  const before = asked();
  // 翻譯
  await page.goto(`${h.baseUrl}/inbox/read/${ids.article}`);
  await page.getByRole("button", { name: "翻譯", exact: true }).click();
  await visible(page.getByRole("alert").getByText("這台裝置還沒設 key", { exact: false }));
  equal(await page.getByRole("alert").getByRole("link", { name: "到設定", exact: true }).getAttribute("href"), "/settings/ai", `${what}: 翻譯 links 設定 › AI`);
  // 產生逐字稿
  await page.goto(`${h.baseUrl}/read/${ids.episode}`);
  await page.getByRole("button", { name: "產生逐字稿" }).click();
  await visible(page.getByRole("alert").getByText("這台裝置還沒設 key", { exact: false }));
  equal(await page.getByRole("alert").getByRole("link", { name: "到設定", exact: true }).getAttribute("href"), "/settings/speech", `${what}: 產生逐字稿 links 設定 › Podcast 逐字稿`);
  // AI on a whiteboard (問 AI's dialog)
  await page.goto(`${h.baseUrl}/s/${ids.space}`);
  await visible(page.locator(".excalidraw"));
  await aiDialog(page).open();
  await visible(panel(page).getByText("這台裝置還沒設 key", { exact: false }));
  equal(await aiDialog(page).box.count(), 0, `${what}: no message box without a key`);
  await panel(page).getByRole("link", { name: "到設定" }).click();
  await page.waitForURL(`${h.baseUrl}/settings/ai`);
  equal(asked(), before, `${what}: nothing is asked of any provider without a key`);
  // and the server answers the same when asked without one
  for (const [path, error] of [[`/api/articles/${ids.article}/translate`, "no_api_key"], [`/api/articles/${ids.episode}/transcribe`, "no_groq_key"]] as const) {
    const res = await h.api(path, { method: "POST" });
    equal([res.status, (await res.json()).error], [409, error], `${what}: ${path} without a key`);
  }
}

/**
 * AI keys live in the browser alone (docs/superpowers/specs/2026-11-18-browser-ai-keys-design.md): 設定 has the server
 * try a key and keeps it in this browser, encrypted; the server keeps none, in no API and not in its database; a job
 * carries the key it needs; another browser has none and says so; taking a key away puts everything back to 還沒設 key.
 */
export async function run(h: Harness) {
  // translated in the inbox only (2026-11-24)
  const article = (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "Plain", body: "Hello there." }) })).json()).article.id as string;
  const episode = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "Episode", body: "Show notes." }) })).json()).id as string;
  equal((await h.api(`/api/articles/${episode}`, { method: "PATCH", body: JSON.stringify({ audioUrl: "http://127.0.0.1:9/ep.mp3" }) })).status, 200, "the episode has audio");
  const space = await createSpace(h, "讀書會");
  const ids = { article, episode, space };

  const page = await h.newPage({ loggedIn: true });
  const sent: { url: string; keys: string[] }[] = [];
  page.on("request", (r) => {
    const keys = Object.keys(r.headers()).filter((k) => k.startsWith("x-think-key-"));
    if (keys.length) sent.push({ url: new URL(r.url()).pathname, keys });
  });

  // 2. a key the provider refuses: said so, and this browser keeps nothing
  await page.goto(`${h.baseUrl}/settings/ai`);
  await visible(page.getByText("key 只存在這個瀏覽器，其他裝置要各自輸入", { exact: false }));
  await page.getByRole("button", { name: "設定 Claude API key" }).click();
  const field = page.getByLabel("Claude API key", { exact: true });
  await field.fill("sk-ant-not-the-right-key-9999");
  await page.getByRole("button", { name: "儲存 Claude API key" }).click();
  await visible(page.getByRole("alert").getByText("Claude API key 不能用"));
  equal((await vaultContents(page)).includes("key:anthropic"), false, "a key Claude refuses is not kept in the browser");
  equal(await page.getByText("已設定", { exact: true }).count(), 0, "nothing shown as kept");

  // 1. the right key: tried, then kept in this browser alone, still there after a reload, shown by its end only
  await field.fill(FAKE_CLAUDE_KEY);
  await page.getByRole("button", { name: "儲存 Claude API key" }).click();
  await visible(page.getByText(HINT));
  await visible(page.getByText("已設定", { exact: true }));
  await page.reload();
  await visible(page.getByText(HINT));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-keys-settings.png`, fullPage: true });
  // in the browser it is sealed: no record holds the key as it is, and the key it is sealed with cannot be taken out
  const kept = await vaultContents(page);
  equal(kept.includes("key:anthropic"), true, "the browser keeps a record for Claude's key");
  equal(kept.includes(FAKE_CLAUDE_KEY) || kept.includes(FAKE_CLAUDE_KEY.slice(-8)), false, "the browser does not keep the key as it is");
  equal(kept.includes("CryptoKey(extractable=false)"), true, "sealed with a key that cannot be exported");
  equal(await page.evaluate((k) => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(k) || document.cookie.includes(k), FAKE_CLAUDE_KEY), false,
    "nor in localStorage, sessionStorage or a cookie");
  // the server has it nowhere: no API sends it back, and its database does not hold it
  for (const path of ["/api/settings/ai", "/api/settings/agent", "/api/settings/groq", "/api/settings/ai-keys/removed", "/api/settings/backup", "/api/auth/me"]) {
    equal((await (await h.api(path)).text()).includes(FAKE_CLAUDE_KEY), false, `${path} has no key`);
  }
  equal((await h.api("/api/settings/ai-keys")).status, 404, "there is no list of keys on the server");
  equal((await h.api("/api/settings/ai-keys/anthropic", { method: "PUT", body: JSON.stringify({ apiKey: FAKE_CLAUDE_KEY }) })).status, 404, "nor a way to keep one there");
  const onDisk = () => ["e2e.db", "e2e.db-wal"].map((f) => join(h.dataDir, f)).filter(existsSync).some((f) => readFileSync(f).includes(FAKE_CLAUDE_KEY));
  equal(onDisk(), false, "the server's database does not hold the key");
  equal(sent, [], "trying a key sends it in the body of that request, never in a header");

  // 3. translating with the browser's key: the fake Claude got this very key, with the one request that starts it
  await page.goto(`${h.baseUrl}/inbox/read/${article}`);
  await page.getByRole("button", { name: "翻譯", exact: true }).click();
  await visible(page.getByRole("heading", { name: "譯：Plain", level: 1 }));
  equal(h.claude.keys.length > 0 && h.claude.keys.every((k) => k === FAKE_CLAUDE_KEY), true, "Claude was asked with the browser's key");
  equal(sent, [{ url: `/api/articles/${article}/translate`, keys: ["x-think-key-anthropic"] }], "the key went with that request alone, and only that key");
  equal(onDisk(), false, "the database still does not hold the key after a job ran with it");
  equal((await (await h.api(`/api/articles/${article}/translation`)).text()).includes(FAKE_CLAUDE_KEY), false, "nor does the job's progress");
  // the server did not keep it for the next job either
  const again = await h.api(`/api/articles/${article}/translate`, { method: "POST" });
  equal([again.status, (await again.json()).error], [409, "no_api_key"], "a request without the key is refused: the last one's is gone");

  // 4. another browser (signed in as the owner too) has no key: every feature says so and points at 設定
  const other = await h.newPage({ loggedIn: true });
  await other.goto(`${h.baseUrl}/settings/ai`);
  await visible(other.getByRole("button", { name: "設定 Claude API key" }));
  equal(await other.getByText(HINT).count(), 0, "the key is not on another browser");
  // 翻譯 is not offered again for the one translated: the others ask about one still in the original
  const untranslated = (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "Plain too", body: "Hello again." }) })).json()).article.id as string;
  ids.article = untranslated;
  await allSayNoKey(h, other, ids, "another browser");
  if (SHOTS) await other.screenshot({ path: `${SHOTS}/ai-keys-other-browser.png`, fullPage: true });
  await other.context().close();

  // 7. taking the keys away on 設定: every feature is back to 還沒設 key
  await keepAiKeys(h, page, { groq: FAKE_GROQ_KEY });
  await visible(page.getByText(`gsk_…${FAKE_GROQ_KEY.slice(-4)}`));
  // the Groq key on 設定 › Podcast 逐字稿, the Claude one on 設定 › AI
  for (const [part, label] of [["speech", "Groq API key"], ["ai", "Claude API key"]] as const) {
    if (part === "ai") await page.goto(`${h.baseUrl}/settings/ai`);
    const asking = nextDialog(page);
    await page.getByRole("button", { name: `拿掉 ${label}` }).click();
    equal(await asking, "confirm", `拿掉 ${label} asks first`);
    // taken away from this browser before leaving the page, or the next page may still find it
    await visible(part === "speech" ? page.getByLabel(label, { exact: true }) : page.getByRole("button", { name: `設定 ${label}` }));
  }
  await visible(page.getByRole("button", { name: "設定 Claude API key" }));
  equal(await page.getByText(HINT).count(), 0, "the hint is gone");
  await visible(page.getByText("這個瀏覽器還沒設 Claude API key，先在上面設定", { exact: false }));
  equal(await page.getByLabel("翻譯的模型", { exact: true }).locator("optgroup").first().getAttribute("label"), "Claude（還沒設 key）", "the model list says so");
  await page.goto(`${h.baseUrl}/settings/speech`);
  await visible(page.getByLabel("Groq API key", { exact: true }));
  equal((await page.locator("#speech-model option[value='whisper-large-v3']").innerText()).includes("還沒設 key"), true, "the speech model says so");
  await eventually(async () => /key:(anthropic|groq)/.test(await vaultContents(page)), false, "the browser keeps neither key any more");
  await page.goto(`${h.baseUrl}/settings/ai`);
  await visible(page.getByRole("button", { name: "設定 Claude API key" }));
  sent.length = 0;
  await allSayNoKey(h, page, ids, "after taking the keys away");
  equal(sent, [], "no key is sent once taken away");

  // signing out forgets the keys in this browser: signing in again starts with none
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await page.goto(`${h.baseUrl}/account`);
  await page.getByRole("button", { name: "登出", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/settings"));
  await eventually(async () => (await vaultContents(page)).includes("key:"), false, "signing out clears the vault");
  await page.context().request.post(`${h.baseUrl}/api/auth/login`, { data: { password: h.password } });
  await page.goto(`${h.baseUrl}/settings/ai`);
  await visible(page.getByRole("button", { name: "設定 Claude API key" }));
}
