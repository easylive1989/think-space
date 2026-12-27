import Database from "better-sqlite3";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Locator, Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, nextDialog, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { defaultChapters, makeEpub, makePdf } from "../book-fixtures";
import { highlightsOf, painted } from "../highlight-helpers";
import {
  authorizeQuery, card, CHATGPT_CALLBACK, CLAUDE_CALLBACK, connectClaude, createSpace, getElements, oauthToken, ownerCookie, PKCE_VERIFIER, putElements, registerClaude, uploadEbook,
} from "../fixtures";
import { buildLoopLink, buildLoopNode, orderBetween } from "@think/shared";

// the Claude connector (docs/superpowers/specs/2026-11-13-claude-connector-design.md): Claude finds where to log in,
// registers itself, the owner allows it on the site, and with the token it reads Think Space through /mcp; the
// account page and 登出所有裝置 cut it off. With 也允許修改 ticked it also writes (never deletes); without, it cannot

const SHOTS = process.env.E2E_SHOTS;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><rect width="240" height="120" fill="#a0c4ff"/><circle cx="60" cy="60" r="40" fill="#e03131"/></svg>`;
/** a 1×1 PNG */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** the images and 互動頁 this run's server has stored */
const stored = (dir: string, ext: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)).length : 0);
const storedPages = (h: Harness) => stored(join(h.filesDir, "pages"), ".html");
const storedFiles = (h: Harness) => stored(h.filesDir, ".webp");

/** a call to /mcp with a bearer token, as Claude makes one */
const mcpStatus = async (h: Harness, token: string) => (await fetch(`${h.baseUrl}/mcp`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
})).status;

async function mcpClient(h: Harness, token: string) {
  const client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${h.baseUrl}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }));
  return client;
}
/**
 * the owner whose yes follows each write at once, while set: what the connector changes of an article or a board that
 * is there is a proposal first (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 7), and most of this
 * scenario is about what is written once it is applied
 */
let saysYes: Harness | undefined;
type Waiting = { id: string; scope: "article" | "space"; scopeId: string; title: string; places: number; source?: string };
const waitingFor = async (h: Harness) => (await (await h.api("/api/proposals")).json()).waiting as Waiting[];
const decide = (h: Harness, p: Waiting, what: "apply" | "reject") =>
  h.api(`/api/${p.scope === "article" ? "articles" : "spaces"}/${p.scopeId}/ai/proposals/${p.id}/${what}`, { method: "POST", body: "{}" });
const callJson = async (client: Client, name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text: string }[])[0]!.text;
  if (r.isError) throw new Error(`${name}: ${text}`);
  const said = JSON.parse(text);
  if (saysYes && said?.proposed === true) {
    for (const p of await waitingFor(saysYes)) equal((await decide(saysYes, p, "apply")).status, 200, `${name}: what it proposed, applied`);
  }
  return said;
};

/** where a card is once it stays put: a space opens and then zooms to show all of it */
async function settledBox(page: Page, card: Locator) {
  let b = (await card.first().boundingBox())!;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100);
    const next = (await card.first().boundingBox())!;
    if (next.x === b.x && next.y === b.y && next.width === b.width) break;
    b = next;
  }
  return b;
}

/** the page's next trip to Claude's (or ChatGPT's) callback, caught before it leaves this machine */
function caughtCallback(page: Page, site = "https://claude.ai"): Promise<URL> {
  return new Promise((ok) => {
    void page.route(`${site}/**`, async (route) => {
      ok(new URL(route.request().url()));
      await route.fulfill({ status: 200, contentType: "text/html", body: "<p>back at the AI</p>" });
    });
  });
}

export async function run(h: Harness) {
  // what Claude will be asked about: a hidden space and an article in a folder, and the library (素材庫)
  equal((await h.api("/api/library", { method: "PUT", body: JSON.stringify({ items: LIBRARY, base: 0 }) })).status, 200, "the library saved");
  const spaceId = await createSpace(h, "連接測試白板");
  const sticky = card("sticky", "連接器找得到的便利貼 QQZ", { x: 0, y: 0 });
  await putElements(h, spaceId, [sticky]);
  const folder = await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name: "讀書" }) })).json();
  const article = await (await h.api("/api/articles", {
    method: "POST", body: JSON.stringify({ title: "連接器的筆記", body: `有提到 [[${sticky.id}|便利貼]] 與 QQZ`, folderId: folder.id }),
  })).json();

  // 1. without a token: 401, pointing at the resource metadata, which points at the authorization server
  const bare = await fetch(`${h.baseUrl}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  equal(bare.status, 401, "/mcp without a token");
  const pointer = /resource_metadata="([^"]+)"/.exec(bare.headers.get("www-authenticate") ?? "")?.[1];
  equal(pointer, `${h.baseUrl}/.well-known/oauth-protected-resource/mcp`, "WWW-Authenticate points at the metadata");
  const resource = await (await fetch(pointer!)).json();
  equal([resource.resource, resource.authorization_servers], [`${h.baseUrl}/mcp`, [h.baseUrl]], "resource metadata");
  const as = await (await fetch(`${h.baseUrl}/.well-known/oauth-authorization-server`)).json();
  equal([as.authorization_endpoint, as.token_endpoint, as.registration_endpoint, as.code_challenge_methods_supported],
    [`${h.baseUrl}/oauth/authorize`, `${h.baseUrl}/api/oauth/token`, `${h.baseUrl}/api/oauth/register`, ["S256"]], "authorization server metadata");

  // 3. an address that is not Claude's (or the owner's computer) cannot be registered
  const evil = await registerClaude(h, ["https://evil.example/callback"]);
  equal([evil.status, evil.body.error], [400, "invalid_redirect_uri"], "registering another site's address");

  // a code made now is past its minute by the end
  const late = await connectLater(h);

  // 2. the whole thing in a browser: not logged in, sent to log in (a wrong password gets nothing), back, 允許
  const { body: client } = await registerClaude(h);
  const page = await h.newPage();
  await page.goto(`${h.baseUrl}/oauth/authorize?${authorizeQuery(h, client.client_id, "state-1")}`);
  await page.getByRole("link", { name: "登入" }).click();
  await page.getByLabel("密碼").fill("not the password");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await visible(page.getByText("密碼錯誤"));
  await page.getByLabel("密碼").fill(h.password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await visible(page.getByRole("heading", { name: "允許 Claude 使用你的 Think Space？" }));
  equal(new URL(page.url()).pathname, "/oauth/authorize", "back on the authorization page after logging in");
  await visible(page.getByText(/只有你自己剛才從 Claude 發起的連線，才按「允許」。.*請按「拒絕」，不然對方的 Claude 會讀得到你的內容。/));
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/授權頁.png` });
  }
  const back = caughtCallback(page);
  await page.getByRole("button", { name: "允許" }).click();
  const callback = await back;
  equal([callback.origin + callback.pathname, callback.searchParams.get("state"), callback.searchParams.get("iss")], [CLAUDE_CALLBACK, "state-1", h.baseUrl],
    "sent back to Claude with the state and the issuer (RFC 9207)");
  const code = callback.searchParams.get("code")!;

  // 3. a wrong verifier gets nothing; the right one gets tokens
  const wrong = await oauthToken(h, { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, code_verifier: "w".repeat(64), client_id: client.client_id });
  equal([wrong.status, wrong.body.error], [400, "invalid_grant"], "a wrong PKCE verifier");
  const got = await oauthToken(h, { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, code_verifier: PKCE_VERIFIER, client_id: client.client_id });
  equal([got.status, got.body.token_type, got.body.scope], [200, "Bearer", "think"], "tokens for the code");
  let tokens = got.body as { access_token: string; refresh_token: string };

  // 4, 5. Claude reads Think Space: the same as the site shows
  const mcp = await mcpClient(h, tokens.access_token);
  const { tools } = await mcp.listTools();
  equal(tools.filter((t) => t.annotations?.readOnlyHint === true).length, 12, "twelve reading tools (read_news is gone, list_library and read_book are new)");
  equal(tools.some((t) => /delete|remove/.test(t.name)), false, "no tool deletes");
  const found = await callJson(mcp, "search", { query: "QQZ" });
  const site = await (await h.api(`/api/search?q=QQZ`)).json();
  equal(found.cards.map((c: { id: string }) => c.id), site.elements.map((e: { element: { id: string } }) => e.element.id), "search finds the cards the site finds");
  equal(found.articles.map((a: { id: string }) => a.id), site.articles.map((a: { article: { id: string } }) => a.article.id), "search finds the articles the site finds");
  equal(found.cards.map((c: { id: string }) => c.id), [sticky.id], "the hidden space's card is found");
  const space = await callJson(mcp, "read_space", { space: "連接測試白板" });
  const onSite = await (await h.api(`/api/spaces/${spaceId}/elements`)).json();
  equal(space.elements.map((e: { id: string; text: string }) => [e.id, e.text]), onSite.elements.map((e: { id: string; text: string }) => [e.id, e.text]), "read_space");
  const read = await callJson(mcp, "read_article", { article: article.id });
  const articleOnSite = await (await h.api(`/api/articles/${article.id}`)).json();
  equal([read.title, read.body, read.folder, read.mentions], [articleOnSite.title, articleOnSite.body, "讀書", [sticky.id]], "read_article");

  // 7. allowed without 也允許修改: every writing tool is refused, and nothing changes
  const before = await (await h.api("/api/articles")).json();
  const filesBefore = storedFiles(h);
  const pagesBefore = storedPages(h);
  for (const [name, args] of [
    ["create_note", { title: "不該出現的筆記", body: "x" }], ["edit_article", { article: article.id, version: read.version, body: "改掉" }],
    ["add_to_space", { space: spaceId, items: [{ type: "sticky", text: "不該出現的便利貼" }] }], ["create_space", { name: "不該出現的白板" }],
    ["add_to_space", { space: spaceId, items: [{ type: "library", item: "資料庫", x: 0, y: 0 }] }],
    ["upload_image", { svg: SVG }],
    ["upload_page", { html: "<p>不該出現的互動頁</p>" }],
    ["add_to_space", { space: spaceId, items: [{ type: "page", page: "anypage", x: 0, y: 0 }] }],
    ["create_space", { name: "不該出現的心智圖", kind: "mindmap" }],
    ["add_to_mindmap", { space: spaceId, parent: "anynode", nodes: [{ text: "不該出現的節點" }] }],
    ["update_mindmap", { space: spaceId, changes: [{ id: "anynode", version: 1, text: "不該出現" }] }],
    ["create_space", { name: "不該出現的系統循環圖", kind: "loops" }],
    ["add_to_loopdiagram", { space: spaceId, variables: [{ text: "不該出現的變數" }] }],
    ["update_loopdiagram", { space: spaceId, changes: [{ id: "anynode", version: 1, text: "不該出現" }] }],
  ] as const) {
    const r = await mcp.callTool({ name, arguments: args });
    equal([r.isError, (r.content as { text: string }[])[0]!.text.includes("只能讀")], [true, true], `a read-only connection's ${name}`);
  }
  equal(await (await h.api("/api/articles")).json(), before, "the articles after a read-only connection tried to write");
  equal((await (await h.api(`/api/spaces/${spaceId}/elements`)).json()).elements.length, 1, "the space after a read-only connection tried to write");
  equal((await (await h.api("/api/spaces")).json()).length, 1, "no space added by a read-only connection");
  equal(storedFiles(h), filesBefore, "no image stored by a read-only connection");
  equal(storedPages(h), pagesBefore, "no 互動頁 stored by a read-only connection");
  equal(await waitingFor(h), [], "nothing proposed by a read-only connection either");
  //    reading the library is reading: a read-only connection may
  equal((await callJson(mcp, "list_library", {})).total, LIBRARY.length, "a read-only connection lists the library");
  await mcp.close();

  await writing(h);

  // 2. a refresh token gives new tokens; sent again at once (a retry) it gives another set, and the first set stops working
  const refreshed = await oauthToken(h, { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id });
  equal(refreshed.status, 200, "refreshing");
  equal(await mcpStatus(h, tokens.access_token), 401, "the access token before refreshing");
  const retry = await oauthToken(h, { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id });
  equal(retry.status, 200, "a refresh sent again at once");
  equal(await mcpStatus(h, refreshed.body.access_token), 401, "the tokens a retry replaced");
  tokens = retry.body;
  equal(await mcpStatus(h, tokens.access_token), 200, "the refreshed access token");
  const bogus = await oauthToken(h, { grant_type: "refresh_token", refresh_token: "tsr_madeup", client_id: client.client_id });
  equal([bogus.status, bogus.body.error], [400, "invalid_grant"], "a made-up refresh token");

  // 3. the code again: refused, and what it gave stops working
  const reused = await oauthToken(h, { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, code_verifier: PKCE_VERIFIER, client_id: client.client_id });
  equal([reused.status, reused.body.error], [400, "invalid_grant"], "a code used twice");
  equal(await mcpStatus(h, tokens.access_token), 401, "tokens of a code used twice");

  // 3. the page will not send a code to an address the client did not register (拒絕 is ChatGPT's C: the same page)
  await page.unrouteAll();
  await page.goto(`${h.baseUrl}/oauth/authorize?${new URLSearchParams({ ...Object.fromEntries(authorizeQuery(h, client.client_id)), redirect_uri: "http://localhost:9/cb" })}`);
  await visible(page.getByRole("alert").getByText("這台電腦以外的地方"));
  equal(await page.getByRole("button", { name: "允許" }).count(), 0, "no 允許 for an address not registered");
  await page.close();

  // the books and highlights, read and drawn through /mcp (before 登出所有裝置 ends the harness's session)
  await books(h);

  // 6. 登出所有裝置 ends every connection (設定 lists them and cuts one off: ChatGPT's E)
  const owner = await h.newPage({ loggedIn: true });
  const another = await connectClaude(h);
  equal(await mcpStatus(h, another.tokens.access_token), 200, "another connection");
  // 登出所有裝置 is in 設定 › 帳號
  await owner.goto(`${h.baseUrl}/settings/account`);
  await visible(owner.getByRole("button", { name: "登出所有裝置" }));
  const everywhere = nextDialog(owner);
  await owner.getByRole("button", { name: "登出所有裝置" }).click();
  await everywhere;
  await owner.waitForURL(`${h.baseUrl}/`);
  equal(await mcpStatus(h, another.tokens.access_token), 401, "a token after 登出所有裝置");
  const refreshAfter = await oauthToken(h, { grant_type: "refresh_token", refresh_token: another.tokens.refresh_token, client_id: another.clientId });
  equal(refreshAfter.body.error, "invalid_grant", "a refresh token after 登出所有裝置");
  await owner.close();

  await chatgpt(h, sticky.id);
  await muse(h, sticky.id);

  // 3. a code past its minute
  await late();
}

/**
 * ChatGPT connects the same way (developers.openai.com/plugins/build/auth): it may register only its own callbacks,
 * the owner allows it on a page that names it by where the code goes, the answer names the site (RFC 9207, so ChatGPT
 * uses its stable callback), and its token reads Think Space through /mcp; 設定 lists it beside Claude.
 */
async function chatgpt(h: Harness, stickyId: string) {
  // A. its stable callback and one with a callback id register; nothing else on (or like) chatgpt.com does (one try each
  //    way: registering is limited to a few a minute, and the unit tests go through every address)
  const stable = await registerClaude(h, [CHATGPT_CALLBACK, "https://chatgpt.com/connector/oauth/e2e_cb-1"], "ChatGPT");
  equal(stable.status, 201, "registering ChatGPT's stable callback and one with an id");
  const unlike = await registerClaude(h, ["https://chatgpt.com/somewhere-else", "https://evil.chatgpt.com/connector_platform_oauth_redirect",
    "http://chatgpt.com/connector_platform_oauth_redirect"], "ChatGPT");
  equal([unlike.status, unlike.body.error], [400, "invalid_redirect_uri"], "registering addresses only like ChatGPT's");

  // D. the metadata says the answer names the issuer
  const as = await (await fetch(`${h.baseUrl}/.well-known/oauth-authorization-server`)).json();
  equal([as.issuer, as.authorization_response_iss_parameter_supported], [h.baseUrl, true], "the metadata names the issuer and says the answer carries it");

  // B. the whole thing in a browser, as ChatGPT sends the owner: the page names ChatGPT, 允許 goes back with code, state and iss
  const page = await h.newPage({ loggedIn: true });
  const back = caughtCallback(page, "https://chatgpt.com");
  await page.goto(`${h.baseUrl}/oauth/authorize?${authorizeQuery(h, stable.body.client_id, "gpt-1", CHATGPT_CALLBACK)}`);
  await visible(page.getByRole("heading", { name: "允許 ChatGPT 使用你的 Think Space？" }));
  await visible(page.getByText(/授權會送回 chatgpt\.com/));
  await visible(page.getByText(/只有你自己剛才從 ChatGPT 發起的連線，才按「允許」。.*請按「拒絕」，不然對方的 ChatGPT 會讀得到你的內容。/));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/授權頁-ChatGPT.png` });
  await page.getByRole("button", { name: "允許" }).click();
  const callback = await back;
  equal([callback.origin + callback.pathname, callback.searchParams.get("state"), callback.searchParams.get("iss")], [CHATGPT_CALLBACK, "gpt-1", h.baseUrl],
    "sent back to ChatGPT with the state and the issuer");
  const got = await oauthToken(h, {
    grant_type: "authorization_code", code: callback.searchParams.get("code")!, redirect_uri: CHATGPT_CALLBACK, code_verifier: PKCE_VERIFIER,
    client_id: stable.body.client_id, resource: `${h.baseUrl}/mcp`,
  });
  equal([got.status, got.body.scope], [200, "think"], "ChatGPT's tokens");
  const mcp = await mcpClient(h, got.body.access_token);
  const read = await callJson(mcp, "read_space", { space: "連接測試白板" });
  // (the site's own API is not asked here: 登出所有裝置 just ended the harness's session)
  equal(read.elements.some((e: { id: string }) => e.id === stickyId), true, "ChatGPT reads the space through /mcp");
  await mcp.close();

  // C. 拒絕 goes back to ChatGPT with access_denied, naming the issuer too
  await page.unrouteAll();
  const denied = caughtCallback(page, "https://chatgpt.com");
  await page.goto(`${h.baseUrl}/oauth/authorize?${authorizeQuery(h, stable.body.client_id, "gpt-2", CHATGPT_CALLBACK)}`);
  await page.getByRole("button", { name: "拒絕" }).click();
  const refusal = await denied;
  equal([refusal.searchParams.get("error"), refusal.searchParams.get("state"), refusal.searchParams.get("iss"), refusal.searchParams.get("code")],
    ["access_denied", "gpt-2", h.baseUrl, null], "拒絕 sends ChatGPT back with access_denied and the issuer");
  await page.unrouteAll();

  // E. 設定 lists Claude and ChatGPT side by side (and nothing that has stopped working); each is cut off on its own,
  //    asked first, the other left as it was
  const claude = await connectClaude(h);
  await page.goto(`${h.baseUrl}/settings/connections`);
  await visible(page.getByRole("heading", { name: "連接的 AI" }));
  const rows = page.locator(".account-connections li");
  await visible(rows.filter({ hasText: "ChatGPT" }));
  await visible(rows.filter({ hasText: "Claude" }));
  equal(await rows.count(), 2, "Claude and ChatGPT listed");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/連接的AI.png` });
  for (const [name, token, left] of [["ChatGPT", got.body.access_token, 1], ["Claude", claude.tokens.access_token, 0]] as const) {
    const asked = nextDialog(page);
    await rows.filter({ hasText: name }).getByRole("button", { name: "中斷連線" }).click();
    equal(await asked, "confirm", `disconnecting ${name} asks first`);
    await eventually(() => mcpStatus(h, token), 401, `${name} cut off`);
    await eventually(() => rows.count(), left, `${left} connection(s) left once ${name} is cut off`);
  }
  equal(await mcpStatus(h, claude.tokens.access_token), 401, "a disconnected token");
  await visible(page.getByText("還沒有連接任何 AI。"));
  await page.close();
}

/** where Meta's Muse is sent back (it registers the last two together) */
const MUSE_CALLBACK = "https://muse.ai/api/hatch/oauth/callback";
const MUSE_TEST_CALLBACK = "https://platform.muse.ai/oauth/credential-test/callback";

/**
 * Meta's Muse connects the same way (2026-12-10): only its own callbacks register, the page names it by where the code
 * goes, its token reads through /mcp, 設定 lists it, and what it changes on an article waits as Muse's proposal.
 */
async function muse(h: Harness, stickyId: string) {
  // 1. its callbacks register; ones only like them do not (the unit tests go through every address). Registering is
  //    held to a few a minute from one address, which the scenario has used up, so Muse comes from its own (as from Meta)
  const registerMuse = async (uris: string[]) => {
    const res = await fetch(`${h.baseUrl}/api/oauth/register`, {
      method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" }, body: JSON.stringify({ client_name: "Muse", redirect_uris: uris }),
    });
    return { status: res.status, body: await res.json() };
  };
  const reg = await registerMuse([MUSE_TEST_CALLBACK, MUSE_CALLBACK]);
  equal([reg.status, reg.body.redirect_uris], [201, [MUSE_TEST_CALLBACK, MUSE_CALLBACK]], "registering Muse's callbacks");
  const unlike = await registerMuse(["https://evil.muse.ai/api/hatch/oauth/callback", "http://muse.ai/api/hatch/oauth/callback",
    "https://muse.ai/api/hatch/oauth/callback/x"]);
  equal([unlike.status, unlike.body.error], [400, "invalid_redirect_uri"], "registering addresses only like Muse's");

  // 2. in a browser: the page names Muse, 允許 goes back to muse.ai with code, state and iss; its token reads the space
  const page = await h.newPage({ loggedIn: true });
  const back = caughtCallback(page, "https://muse.ai");
  await page.goto(`${h.baseUrl}/oauth/authorize?${authorizeQuery(h, reg.body.client_id, "muse-1", MUSE_CALLBACK)}`);
  await visible(page.getByRole("heading", { name: "允許 Muse 使用你的 Think Space？" }));
  await visible(page.getByText(/授權會送回 muse\.ai/));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/授權頁-Muse.png` });
  await page.getByRole("checkbox", { name: /也允許修改/ }).check();
  await page.getByRole("button", { name: "允許" }).click();
  const callback = await back;
  equal([callback.origin + callback.pathname, callback.searchParams.get("state"), callback.searchParams.get("iss")], [MUSE_CALLBACK, "muse-1", h.baseUrl],
    "sent back to Muse with the state and the issuer");
  const got = await oauthToken(h, {
    grant_type: "authorization_code", code: callback.searchParams.get("code")!, redirect_uri: MUSE_CALLBACK, code_verifier: PKCE_VERIFIER,
    client_id: reg.body.client_id, resource: `${h.baseUrl}/mcp`,
  });
  equal([got.status, got.body.scope], [200, "think think:write"], "Muse's tokens, allowed to write");
  const mcp = await mcpClient(h, got.body.access_token);
  const read = await callJson(mcp, "read_space", { space: "連接測試白板" });
  equal(read.elements.some((e: { id: string }) => e.id === stickyId), true, "Muse reads the space through /mcp");

  // 5. a new note is written; a change to it waits as Muse's proposal (登出所有裝置 ended the harness's session: log in again)
  const note = await callJson(mcp, "create_note", { title: "Muse 的筆記", body: "原本的字。" });
  const before = await callJson(mcp, "read_article", { article: note.id });
  const said = await callJson(mcp, "edit_article", { article: note.id, version: before.version, body: "Muse 改的字。" });
  equal([said.proposed, said.proposal.places], [true, 1], "Muse's change is proposed");
  const cookie = await ownerCookie(h);
  const waiting = (await (await fetch(`${h.baseUrl}/api/proposals`, { headers: { cookie } })).json()).waiting as Waiting[];
  equal(waiting.filter((p) => p.scopeId === note.id).map((p) => p.source), ["Muse"], "the proposal waits, named Muse's");
  await mcp.close();

  // 4. 設定 lists Muse, allowed to write (拒絕 and 中斷連線 are the same page and button as ChatGPT's C and E)
  await page.unrouteAll();
  await page.goto(`${h.baseUrl}/settings/connections`);
  const row = page.locator(".account-connections li").filter({ hasText: "Muse" });
  await visible(row);
  await visible(row.getByText(/可讀可寫/));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/連接的AI-Muse.png` });
  await page.close();
}

/** 7. a connection allowed to write (也允許修改 ticked): what it adds and changes shows on the site; stale versions conflict */
async function writing(h: Harness) {
  // a web page to save and a feed whose entries are such pages
  const site = createServer((req, res) => {
    if (req.url === "/pic.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(PNG);
      return;
    }
    if (req.url === "/feed.xml") {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>連接器的部落格</title><link>${at("/")}</link>
        <item><title>要存的條目</title><link>${at("/keep")}</link><guid>keep</guid></item>
        <item><title>要略過的條目</title><link>${at("/skip")}</link><guid>skip</guid></item></channel></rss>`);
      return;
    }
    const title = req.url === "/keep" ? "收件匣存下的網頁" : "Claude 存的網頁";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><head><title>${title}</title></head><body><article><h1>${title}</h1>
      ${"<p>這是一段夠長的正文，讓擷取程式認得出這是可以閱讀的文章內容。</p>".repeat(8)}</article></body></html>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;
  try {
    equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: at("/feed.xml") }) })).status, 201, "subscribed");

    // 2. in the browser, 也允許修改 ticked
    const { body: client } = await registerClaude(h);
    const page = await h.newPage({ loggedIn: true });
    await page.goto(`${h.baseUrl}/oauth/authorize?${authorizeQuery(h, client.client_id, "state-w")}`);
    await page.getByRole("checkbox", { name: /也允許修改/ }).check();
    await visible(page.getByText("Claude 可以新增與修改，但不能刪除任何東西。"));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/授權頁-允許修改.png` });
    const back = caughtCallback(page);
    await page.getByRole("button", { name: "允許" }).click();
    const code = (await back).searchParams.get("code")!;
    const got = await oauthToken(h, { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, code_verifier: PKCE_VERIFIER, client_id: client.client_id });
    equal(got.body.scope, "think think:write", "a connection allowed to write");
    await page.unrouteAll();
    const mcp = await mcpClient(h, got.body.access_token);
    await proposals(h, mcp, page);
    saysYes = h;
    const articles = async () => (await (await h.api("/api/articles")).json()) as { id: string; title: string; folderId?: string }[];

    // a note in a new folder, seen in the reading area's tree
    const folder = await callJson(mcp, "create_folder", { name: "Claude 的資料夾" });
    const note = await callJson(mcp, "create_note", { title: "Claude 寫的筆記", body: "第一版內文", folder: "Claude 的資料夾" });
    equal((await articles()).find((a) => a.id === note.id)?.folderId, folder.id, "the note is in the folder");
    await page.goto(`${h.baseUrl}/read/${note.id}`);
    const tree = page.getByRole("navigation", { name: "目錄" });
    const folderItem = tree.getByRole("treeitem").filter({ has: page.locator(":scope > .tree-folder", { hasText: "Claude 的資料夾" }) });
    await visible(folderItem.locator(".tree-row", { hasText: "Claude 寫的筆記" }));
    await visible(page.getByText("第一版內文"));

    // editing from an old version: a conflict, and the site's text stays; from the right one, it shows on the site
    const read = await callJson(mcp, "read_article", { article: note.id });
    equal((await h.api(`/api/articles/${note.id}`, { method: "PATCH", body: JSON.stringify({ base: read.version, body: "網站上改的內文" }) })).status, 200, "edited on the site");
    const stale = await mcp.callTool({ name: "edit_article", arguments: { article: note.id, version: read.version, body: "Claude 用舊版本改的" } });
    equal(stale.isError, true, "editing from an old version");
    equal((await (await h.api(`/api/articles/${note.id}`)).json()).body, "網站上改的內文", "the article after a conflict");
    const fresh = await callJson(mcp, "read_article", { article: note.id });
    await callJson(mcp, "edit_article", { article: note.id, version: fresh.version, body: "Claude 改好的內文" });
    await page.reload();
    await visible(page.getByText("Claude 改好的內文"));

    // a web page saved into the inbox (存網址), once; with a folder, kept in 文件
    const saved = await callJson(mcp, "save_url", { url: at("/page") });
    equal([saved.title, saved.folder, saved.inbox, saved.alreadySaved], ["Claude 存的網頁", null, true, false], "save_url");
    equal((await articles()).some((a) => a.id === saved.id), false, "in the inbox, not in 文件");
    const again = await callJson(mcp, "save_url", { url: at("/page") });
    equal([again.id, again.alreadySaved], [saved.id, true], "the same address again");

    // content of any format sent in, under its own name, replaced by the same key; read, then kept in 文件
    const news = await callJson(mcp, "add_to_inbox", { title: "Claude 的日報", body: "# 頭條", source: "每日新聞", key: "news:1" });
    equal((await callJson(mcp, "add_to_inbox", { title: "Claude 的日報", body: "# 新頭條", source: "每日新聞", key: "news:1" })).id, news.id, "the same key replaces it");
    equal((await callJson(mcp, "read_article", { article: news.id })).inbox, true, "read in the inbox");

    // the inbox: one fetched then kept (into 文件), one skipped; the sent-in ones listed with them
    const inbox = await callJson(mcp, "list_inbox", {}) as { id: string; title: string; origin: string }[];
    equal(inbox.filter((i) => i.origin === "feed").map((i) => i.title).sort(), ["要存的條目", "要略過的條目"], "the inbox");
    equal(inbox.filter((i) => i.origin === "saved").map((i) => i.title).sort(), ["Claude 存的網頁", "Claude 的日報"], "what was sent in");
    const entry = inbox.find((i) => i.title === "要存的條目")!.id;
    const fetched = await callJson(mcp, "save_inbox_item", { id: entry });
    equal(fetched.inbox, true, "its full text fetched, still in the inbox");
    const kept = await callJson(mcp, "keep_article", { id: entry });
    await callJson(mcp, "skip_inbox_item", { id: inbox.find((i) => i.title === "要略過的條目")!.id });
    await callJson(mcp, "keep_article", { id: saved.id });
    await callJson(mcp, "keep_article", { id: news.id });
    equal(await callJson(mcp, "list_inbox", {}), [], "the inbox after keeping and skipping");
    equal((await articles()).find((a) => a.id === kept.id)?.title, "收件匣存下的網頁", "the kept entry is in 文件");

    // a whiteboard with a sticky, a frame and a card in it, an embed and arrows, as the canvas shows them
    const space = await callJson(mcp, "create_space", { name: "Claude 的白板" });
    equal("isPublic" in space, false, "a new whiteboard: nothing about who sees it");
    const added = await callJson(mcp, "add_to_space", { space: space.id, items: [
      { type: "frame", ref: "f", name: "Claude 的框", x: 0, y: 0, width: 700, height: 400 },
      { type: "sticky", ref: "a", text: "框裡的便利貼", x: 40, y: 60, frame: "f" },
      { type: "sticky", ref: "b", text: "框裡的第二張", x: 400, y: 60, frame: "f" },
      { type: "sticky", ref: "c", text: "旁邊的便利貼" },
      { type: "embed", url: "https://example.com/claude", title: "Claude 放的網頁" },
      { type: "arrow", from: "a", to: "b" },
      { type: "arrow", from: "b", to: "c" },
    ] });
    // rectangle, ellipse and plain text cards are gone: the tool takes no such item, and writes nothing
    const refused = await mcp.callTool({ name: "add_to_space", arguments: { space: space.id, items: [{ type: "rectangle", text: "框卡" }] } });
    equal(refused.isError, true, "no rectangle card from the connector");
    // who called what is kept, with whether it worked (docs/adr/0111-agent-log-and-connector-calls.md), and none of its words
    const calls = new Database(join(h.dataDir, "e2e.db"), { readonly: true });
    const called = calls.prepare("SELECT * FROM connector_calls ORDER BY id DESC").all() as Record<string, unknown>[];
    calls.close();
    equal([called[0]!.app, called[0]!.tool, called[0]!.ok], ["Claude", "add_to_space", 0], "the refused call kept");
    equal(called.some((c) => c.ok === 1), true, "the ones that worked too");
    equal(JSON.stringify(called).includes("框卡"), false, "nothing of what was asked");
    // a 心智圖 (2026-11-26): made, read as a tree, branches added and nodes changed by the versions read (a stale one
    // writes nothing), add_to_space pointing at add_to_mindmap; the map in the browser shows it
    {
      const map = await callJson(mcp, "create_space", { name: "Claude 的心智圖", kind: "mindmap" });
      equal(map.kind, "mindmap", "a mind map made by the connector");
      const first = await callJson(mcp, "read_space", { space: map.id });
      equal([first.space.kind, first.root.text, first.root.children], ["mindmap", "Claude 的心智圖", undefined], "read as a tree: its centre alone");
      const added = await callJson(mcp, "add_to_mindmap", { space: map.id, parent: first.root.id, nodes: [
        { text: "原因", ref: "why", children: [{ text: "習慣" }, { text: "環境" }] }, { text: "做法" },
      ] });
      type Made = { id: string; ref?: string; text: string; version: number };
      const made = Object.fromEntries((added.created as Made[]).map((c) => [c.text, c]));
      equal((added.created as Made[]).map((c) => [c.ref ?? null, c.text]), [["why", "原因"], [null, "習慣"], [null, "環境"], [null, "做法"]], "each new node, in order");
      await callJson(mcp, "update_mindmap", { space: map.id, changes: [
        { id: made["習慣"]!.id, version: made["習慣"]!.version, text: "舊習慣", parent: made["做法"]!.id },
        { id: made["原因"]!.id, version: made["原因"]!.version, color: "red" },
      ] });
      const stale = await mcp.callTool({ name: "update_mindmap", arguments: { space: map.id, changes: [
        { id: made["環境"]!.id, version: made["環境"]!.version, text: "這個可以" },
        { id: made["習慣"]!.id, version: made["習慣"]!.version, text: "不該寫入" },
      ] } });
      equal([stale.isError, JSON.stringify(stale.content).includes("被改過")], [true, true], "a stale version is a conflict");
      type Read = { text: string; color?: string; children?: Read[] };
      const lines = (n: Read, depth = 0): string[] => [`${"  ".repeat(depth)}${n.text}${n.color ? ` (${n.color})` : ""}`, ...(n.children ?? []).flatMap((c) => lines(c, depth + 1))];
      equal(lines((await callJson(mcp, "read_space", { space: map.id })).root),
        ["Claude 的心智圖", "  原因 (red)", "    環境", "  做法", "    舊習慣"], "read back: changed, moved, coloured; nothing of the stale one");
      const onMap = await mcp.callTool({ name: "add_to_space", arguments: { space: map.id, items: [{ type: "sticky", text: "不該放上心智圖" }] } });
      equal([onMap.isError, JSON.stringify(onMap.content).includes("add_to_mindmap")], [true, true], "add_to_space on a mind map points at add_to_mindmap");
      const onBoard = await mcp.callTool({ name: "add_to_mindmap", arguments: { space: space.id, parent: "x", nodes: [{ text: "不該出現" }] } });
      equal([onBoard.isError, JSON.stringify(onBoard.content).includes("add_to_space")], [true, true], "add_to_mindmap on a free board points at add_to_space");
      await page.goto(`${h.baseUrl}/s/${map.id}`);
      await visible(page.locator(".mind-node", { hasText: "舊習慣" }));
      await visible(page.locator(".mind-node", { hasText: "環境" }));
      // layout "radial" on the centre: the map opens 放射
      const root = (await callJson(mcp, "read_space", { space: map.id })).root as { id: string; version: number };
      await callJson(mcp, "update_mindmap", { space: map.id, changes: [{ id: root.id, version: root.version, layout: "radial" }] });
      await page.reload();
      await visible(page.locator(".mind-node", { hasText: "舊習慣" }));
      equal(await page.getByRole("toolbar", { name: "心智圖的工具" }).getByRole("button", { name: "放射" }).getAttribute("aria-pressed"), "true", "radial from the connector");
    }
    // a 系統循環圖 (2026-11-26, Task 8 and 9): made by the connector, empty; read_space gives its variables (and their
    // mentions), its links (+ or −, 延遲) and the loops found in them, named; variables and links added one by one (the
    // same words as a variable there are refused) and as Mermaid (those words are that variable), changed by the
    // versions read (a stale one writes nothing), a loop named by its links (links that are not a loop refused); each
    // board's wrong tools point at the right ones and write nothing; the diagram in the browser shows it
    {
      const made = await callJson(mcp, "create_space", { name: "Claude 的迴路", kind: "loops" });
      equal(made.kind, "loops", "a loop diagram made by the connector");
      const loops = made.id as string;
      type Variable = { id: string; version: number; text: string; color?: string; mentions?: string[] };
      type Link = { id: string; version: number; from: string; to: string; sign: string; delay?: boolean };
      type Loop = { label: string; kind: string; name?: string; hidden?: boolean; variables: string[]; links: string[] };
      type Reading = { space: { kind: string }; chart: { id: string; version: number }; variables: Variable[]; links: Link[]; loops: Loop[]; elements?: unknown };
      const empty: Reading = await callJson(mcp, "read_space", { space: loops });
      equal([empty.space.kind, empty.variables, empty.links, empty.loops, empty.elements], ["loops", [], [], [], undefined], "read as a loop diagram: empty");
      const chart = (await getElements(h, loops)).find((e) => e.kind === "chart")!;
      await putElements(h, loops, [
        buildLoopNode({ id: "connRead", text: "閱讀量", order: "a1" }),
        buildLoopNode({ id: "connIdea", text: `想法 [[${space.id}|白板]]`, order: "a2" }),
        buildLoopLink({ id: "connOn", from: "connRead", to: "connIdea", order: "a3" }),
        buildLoopLink({ id: "connBack", from: "connIdea", to: "connRead", order: "a4", sign: "-", delay: true }),
        { ...chart, data: { type: "loop", loops: { "connBack connOn": { name: "飽和" } } } },
      ]);
      const read: Reading = await callJson(mcp, "read_space", { space: loops });
      equal(read.variables.map((v) => [v.id, v.text, v.mentions ?? null]), [["connRead", "閱讀量", null], ["connIdea", `想法 [[${space.id}|白板]]`, [space.id]]],
        "read_space on a loop diagram: its variables");
      equal(read.links.map((l) => [l.id, l.from, l.to, l.sign, l.delay ?? false]),
        [["connOn", "connRead", "connIdea", "+", false], ["connBack", "connIdea", "connRead", "-", true]], "its links");
      equal(read.loops, [{ label: "B1", kind: "B", name: "飽和", variables: ["connRead", "connIdea"], links: ["connOn", "connBack"] }], "the loops found, named");
      type Made = { id: string; kind: string; ref?: string; version: number };
      const one = await callJson(mcp, "add_to_loopdiagram", { space: loops,
        variables: [{ text: "寫作", ref: "w", color: "green" }], links: [{ from: "connIdea", to: "w" }, { from: "w", to: "connRead", delay: true }] });
      equal((one.created as Made[]).map((c) => [c.kind, c.ref ?? null]), [["variable", "w"], ["link", null], ["link", null]], "each new variable and link, in order");
      equal((one.loops as Loop[]).map((l) => `${l.label}${l.name ? ` ${l.name}` : ""}`), ["B1 飽和", "R1"], "the loops after it");
      const writing = (one.created as Made[])[0]!.id;
      const twice = await mcp.callTool({ name: "add_to_loopdiagram", arguments: { space: loops, variables: [{ text: "寫作" }] } });
      equal([twice.isError, JSON.stringify(twice.content).includes("已經有一個「寫作」的變數")], [true, true], "the same words as a variable there are refused");
      const pasted = await callJson(mcp, "add_to_loopdiagram", { space: loops, mermaid: 'flowchart LR\n  A[寫作] -->|"+"| B[讀者]\n  B -->|"+ 延遲"| C[閱讀量]' });
      equal((pasted.created as Made[]).map((c) => [c.kind, c.ref ?? null]), [["variable", "B"], ["link", null], ["link", null]], "Mermaid's ids are the refs");
      equal((pasted.matched as Made[]).map((m) => [m.ref, m.id]), [["A", writing], ["C", "connRead"]], "the words of variables there are those variables");
      const now: Reading = await callJson(mcp, "read_space", { space: loops });
      const v = (id: string) => [...now.variables, ...now.links].find((x) => x.id === id)!.version;
      const reader = now.variables.find((x) => x.text === "讀者")!.id;
      const toReader = now.links.find((l) => l.to === reader)!.id;
      const notALoop = await mcp.callTool({ name: "update_loopdiagram", arguments: { space: loops, changes: [
        { id: now.chart.id, version: now.chart.version, loops: [{ links: ["connOn", toReader], name: "不是迴路" }] },
      ] } });
      equal([notALoop.isError, JSON.stringify(notALoop.content).includes("不是一個迴路")], [true, true], "links that are not a loop are refused");
      equal(now.loops.map((l) => [l.label, l.variables.length]), [["B1", 2], ["R1", 3], ["R2", 4]], "a loop through 讀者 too");
      await callJson(mcp, "update_loopdiagram", { space: loops, changes: [
        { id: now.chart.id, version: now.chart.version, loops: [{ links: now.loops[1]!.links, name: "成長" }] },
        { id: "connRead", version: v("connRead"), text: "每週閱讀量", color: "yellow" },
        { id: "connBack", version: v("connBack"), sign: "+", delay: false },
        { id: toReader, version: v(toReader), reverse: true },
      ] });
      const stale = await mcp.callTool({ name: "update_loopdiagram", arguments: { space: loops, changes: [
        { id: "connIdea", version: v("connIdea"), text: "不該寫入" },
        { id: "connRead", version: v("connRead"), color: null },
      ] } });
      equal([stale.isError, JSON.stringify(stale.content).includes("被改過")], [true, true], "a stale version is a conflict");
      const back: Reading = await callJson(mcp, "read_space", { space: loops });
      const word = new Map(back.variables.map((x) => [x.id, x.text.replace(/ \[\[.*\]\]/, "")]));
      equal(back.variables.map((x) => [x.text.replace(/ \[\[.*\]\]/, ""), x.color ?? null]),
        [["每週閱讀量", "yellow"], ["想法", null], ["寫作", "green"], ["讀者", null]], "read back: changed, nothing of the stale one");
      equal(back.links.map((l) => `${word.get(l.from)} ${l.sign}${l.delay ? " 延遲" : ""}→ ${word.get(l.to)}`).sort(), [
        "寫作 + 延遲→ 每週閱讀量", "想法 +→ 寫作", "想法 +→ 每週閱讀量", "每週閱讀量 +→ 想法", "讀者 +→ 寫作", "讀者 + 延遲→ 每週閱讀量",
      ].sort(), "the links: one made +, one turned round");
      equal(back.loops.map((l) => `${l.label}${l.name ? ` ${l.name}` : ""}`), ["R1 飽和", "R2 成長"],
        "飽和 reinforcing now, 成長 named, and the loop through 讀者 gone with the link turned round");
      const mind = ((await (await h.api("/api/spaces")).json()) as { id: string; name: string }[]).find((x) => x.name === "Claude 的心智圖")!.id;
      const before = JSON.stringify(await getElements(h, loops));
      for (const [tool, args, points] of [
        ["add_to_space", { space: loops, items: [{ type: "sticky", text: "不該放上系統循環圖" }] }, "add_to_loopdiagram"],
        ["update_card", { space: loops, id: "connRead", version: 1, text: "不該寫入" }, "add_to_loopdiagram"],
        ["add_to_mindmap", { space: loops, parent: "connRead", nodes: [{ text: "不該出現" }] }, "add_to_loopdiagram"],
        ["update_mindmap", { space: loops, changes: [{ id: "connRead", version: 1, text: "不該寫入" }] }, "add_to_loopdiagram"],
        ["add_to_loopdiagram", { space: mind, variables: [{ text: "不該出現" }] }, "add_to_mindmap"],
        ["update_loopdiagram", { space: space.id, changes: [{ id: "x", version: 1, text: "不該出現" }] }, "add_to_space"],
      ] as const) {
        const said = await mcp.callTool({ name: tool, arguments: args });
        equal([said.isError, JSON.stringify(said.content).includes(points)], [true, true], `${tool} on the wrong board points at ${points}`);
      }
      equal(JSON.stringify(await getElements(h, loops)), before, "nothing written on the loop diagram");
      await page.goto(`${h.baseUrl}/s/${loops}`);
      await visible(page.locator(".loop-var", { hasText: "每週閱讀量" }));
      await visible(page.locator(".loop-var", { hasText: "讀者" }));
      await visible(page.locator('.loop-mark[data-label="R2"]'));
    }
    const ids = Object.fromEntries((added.created as { ref?: string; id: string }[]).filter((c) => c.ref).map((c) => [c.ref, c.id]));
    const onSite = async () => (await (await h.api(`/api/spaces/${space.id}/elements`)).json()).elements as
      { id: string; text: string; version: number; data: { type: string; x: number; frameId?: string; startBinding?: { elementId: string }; endBinding?: { elementId: string } } }[];
    const arrows = (await onSite()).filter((e) => e.data.type === "arrow").map((e) => [e.data.startBinding?.elementId, e.data.endBinding?.elementId]);
    equal(arrows, [[ids.a, ids.b], [ids.b, ids.c]], "the arrows join the right cards");
    equal((await onSite()).find((e) => e.id === ids.a)?.data.frameId, ids.f, "the sticky is in the frame");
    await page.goto(`${h.baseUrl}/s/${space.id}`);
    for (const text of ["框裡的便利貼", "框裡的第二張", "旁邊的便利貼"]) await visible(page.locator(".card", { hasText: text }));
    await visible(page.locator(".embed", { hasText: "Claude 放的網頁" }));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/Claude 的白板.png` });

    // a card changed from an old version: a conflict, its text stays; from the right one, the canvas shows it moved
    const before = (await onSite()).find((e) => e.id === ids.c)!;
    const card = (await callJson(mcp, "read_space", { space: space.id })).elements.find((e: { id: string }) => e.id === ids.c);
    equal(card.version, before.version, "read_space gives the version");
    const staleCard = await mcp.callTool({ name: "update_card", arguments: { space: space.id, id: ids.c, version: card.version - 1, text: "舊版本改的" } });
    equal(staleCard.isError, true, "changing a card from an old version");
    equal((await onSite()).find((e) => e.id === ids.c)?.text, "旁邊的便利貼", "the card after a conflict");
    await callJson(mcp, "update_card", { space: space.id, id: ids.c, version: card.version, text: "Claude 改過的便利貼", x: before.data.x + 200 });
    equal((await onSite()).find((e) => e.id === ids.c)?.data.x, before.data.x + 200, "the card moved");
    await page.reload();
    await visible(page.locator(".card", { hasText: "Claude 改過的便利貼" }));
    // 便利貼的標題 (2026-12-10): a sticky added with a title, read back with it, the title changed by update_card
    {
      const made = await callJson(mcp, "add_to_space", { space: space.id, items: [{ type: "sticky", title: "Claude 的標題", text: "有標題的便利貼", x: 0, y: 900 }] });
      const id = (made.created as { id: string }[])[0]!.id;
      const read = async () => (await callJson(mcp, "read_space", { space: space.id })).elements.find((e: { id: string }) => e.id === id);
      const first = await read();
      equal([first.title, first.text], ["Claude 的標題", "有標題的便利貼"], "a sticky added with its title");
      await callJson(mcp, "update_card", { space: space.id, id, version: first.version, title: "Claude 改過的標題" });
      equal((await read()).title, "Claude 改過的標題", "the title changed by update_card");
      await page.reload();
      await visible(page.locator(".card .card-title", { hasText: "Claude 改過的標題" }));
    }
    await libraryItems(h, mcp, page);
    await nativeElements(mcp);
    await images(h, mcp, page, at("/pic.png"));
    saysYes = undefined;
    await mcp.close();

    // the account page says which connection may write; this one is cut off, so the rest goes on with the first alone
    await page.goto(`${h.baseUrl}/settings/connections`);
    await visible(page.locator(".account-connections li", { hasText: "可讀可寫" }));
    await visible(page.locator(".account-connections li", { hasText: "只能讀" }));
    const writer = ((await (await h.api("/api/oauth/connections")).json()) as { id: string; canWrite: boolean }[]).find((c) => c.canWrite)!;
    equal((await h.api(`/api/oauth/connections/${writer.id}`, { method: "DELETE" })).status, 204, "the writing connection cut off");
    await page.close();
  } finally {
    site.close();
  }
}

/**
 * What the connector changes waits for the owner's yes (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 7
 * and 8): an article, a free board and a 心智圖 are as they were until it is applied on the site, where the proposal
 * says who made it; the ribbon counts what waits and 提議 lists it.
 */
async function proposals(h: Harness, mcp: Client, page: Page) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const BODY = "甲段原本的字。\n\n中段不動。\n\n乙段原本的字。";
  const note = await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "等同意的筆記", body: BODY }) });
  const stored = async () => { const a = await json(`/api/articles/${note.id}`); return [a.version, a.body]; };

  // C1. edit_article: nothing written; the tool says it is proposed and where to say yes; read again, it is as proposed
  const first = await callJson(mcp, "read_article", { article: note.id });
  equal(first.proposed, undefined, "nothing waits at first");
  const said = await callJson(mcp, "edit_article", { article: note.id, version: first.version, body: BODY.replace("甲段原本的字。", "甲段 Claude 改的。") });
  equal([said.proposed, said.proposal.places, said.proposal.url, typeof said.note], [true, 1, `${h.baseUrl}/read/${note.id}`, "string"], "edit_article proposes");
  equal(await stored(), [1, BODY], "the article is as it was");
  const again = await callJson(mcp, "read_article", { article: note.id });
  equal([again.proposed, again.version, again.body.includes("甲段 Claude 改的。")], [true, 1, true], "read again: as proposed, on the same version");

  // C5. it goes on with its own proposal: still one, with both changes
  await callJson(mcp, "edit_article", { article: note.id, version: again.version, body: again.body.replace("乙段原本的字。", "乙段 Claude 也改了。") });
  equal((await waitingFor(h)).map((p) => [p.scope, p.scopeId, p.title, p.places, p.source]), [["article", note.id, "等同意的筆記", 2, "Claude"]], "one proposal waits, Claude's");
  equal(await stored(), [1, BODY], "still nothing written");

  //     where the site's own AI 生成 has a proposal waiting, the connector is told so and writes nothing
  const other = await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "AI 生成先提議的", body: "站內原本的字。" }) });
  const started = await h.api(`/api/articles/${other.id}/ai`, { method: "POST", headers: { "x-think-key-anthropic": FAKE_CLAUDE_KEY },
    body: JSON.stringify({ text: `幫我改 工具：${JSON.stringify([{ name: "edit_article", input: { edits: [{ old: "站內原本的字。", new: "站內 AI 提議的字。" }] } }])}`, files: [] }) });
  equal(started.status, 202, "AI 生成 started");
  await eventually(async () => (await waitingFor(h)).some((p) => p.scopeId === other.id && !p.source), true, "AI 生成's proposal waits", 20_000);
  const refused = await mcp.callTool({ name: "edit_article", arguments: { article: other.id, version: 1, body: "Claude 想蓋過去的字。" } });
  equal([refused.isError, JSON.stringify(refused.content).includes("提議")], [true, true], "refused where another's proposal waits, with the reason");
  const theirs = (await waitingFor(h)).find((p) => p.scopeId === other.id)!;
  equal(theirs.places, 1, "AI 生成's proposal is as it was");
  equal((await decide(h, theirs, "reject")).status, 200, "let go");

  // C9. the ribbon counts what waits; 提議 lists it, and a row leads to the article
  await page.goto(`${h.baseUrl}/spaces`);
  const ribbon = page.getByRole("navigation", { name: "功能列" });
  await visible(ribbon.getByRole("link", { name: "提議，1 份等你同意" }));
  await ribbon.getByRole("link", { name: "提議，1 份等你同意" }).click();
  await visible(page.getByRole("heading", { level: 1, name: "等你同意的提議" }));
  const row = page.getByRole("link", { name: /等同意的筆記/ });
  await visible(row.getByText("Claude 提議了 2 處修改"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/提議清單.png` });
  await row.click();

  // C2. on the article: who proposed it, the difference place by place, one taken and one not, written once; 復原這次
  const strip = page.getByRole("status").filter({ hasText: "Claude 提議了 2 處修改，還沒有改這篇" });
  await visible(strip);
  await visible(page.locator(".article-read .article-body").getByText("甲段原本的字。"));
  await strip.getByRole("button", { name: "看差異" }).click();
  const diff = page.locator(".proposal-review");
  await visible(diff.getByRole("group", { name: "AI 的提議" }).getByText("Claude 提議了 2 處修改"));
  await visible(diff.locator("ins.proposal-new").getByText("甲段 Claude 改的。"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/connector-提議差異.png` });
  await diff.getByRole("button", { name: "接受第 1 處" }).click();
  await diff.getByRole("button", { name: "拒絕第 2 處" }).click();
  await gone(diff);
  await eventually(stored, [2, BODY.replace("甲段原本的字。", "甲段 Claude 改的。")], "only the place taken is written");
  await visible(page.locator(".article-read .article-body").getByText("甲段 Claude 改的。"));
  await gone(ribbon.getByRole("link", { name: /提議/ }));
  //     問 AI keeps it as Claude's, with the article's conversations: said so, and it can be undone like AI's own
  const ai = aiDialog(page);
  await ai.open();
  const panel = ai.dialog;
  await panel.getByRole("navigation", { name: "之前問過的" }).getByRole("button").filter({ hasText: "等同意的筆記" }).first().click();
  await visible(panel.getByText("Claude 提出的修改"));
  await visible(panel.getByText("已套用 1 處修改，拒絕 1 處"));
  await panel.getByRole("button", { name: "復原這次" }).click();
  await eventually(stored, [3, BODY], "復原這次 puts the article back");
  await ai.close();

  // C6. the owner changes the article after it is proposed: the proposal cannot be applied, and no longer waits
  const now = await callJson(mcp, "read_article", { article: note.id });
  await callJson(mcp, "edit_article", { article: note.id, version: now.version, body: `${BODY}\n\nClaude 加的一段。` });
  equal((await h.api(`/api/articles/${note.id}`, { method: "PATCH", body: JSON.stringify({ base: now.version, body: `${BODY}\n\n我自己加的一段。` }) })).status, 200, "the owner edits it meanwhile");
  const late = (await waitingFor(h)).find((p) => p.scopeId === note.id);
  if (late) equal([(await decide(h, late, "apply")).status], [409], "what the article outran is not applied");
  equal((await stored())[1], `${BODY}\n\n我自己加的一段。`, "the owner's text stays");
  equal((await callJson(mcp, "read_article", { article: note.id })).proposed, undefined, "read again: the article as it is");
  equal(await waitingFor(h), [], "nothing waits");

  // C3. a free board: add and change, nothing written; on the board the preview shows it; applied, it is there
  const boardId = await createSpace(h, "等同意的白板");
  const old = card("sticky", "原本的便利貼", { x: 0, y: 0 });
  await putElements(h, boardId, [old]);
  const live = async () => ((await getElements(h, boardId)) as { id: string; text: string; deleted?: boolean }[]).filter((e) => !e.deleted).map((e) => e.text).sort();
  const added = await callJson(mcp, "add_to_space", { space: boardId, items: [{ type: "sticky", text: "Claude 提議加的", x: 300, y: 0 }] });
  equal([added.proposed, added.proposal.url], [true, `${h.baseUrl}/s/${boardId}`], "add_to_space proposes");
  const read = await callJson(mcp, "read_space", { space: boardId });
  equal([read.proposed, read.elements.length], [true, 2], "read_space: as proposed");
  const mine = read.elements.find((e: { id: string }) => e.id === old.id);
  await callJson(mcp, "update_card", { space: boardId, id: old.id, version: mine.version, text: "Claude 提議改的" });
  equal(await live(), ["原本的便利貼"], "the board is as it was");
  await page.goto(`${h.baseUrl}/s/${boardId}`);
  await visible(page.locator(".card", { hasText: "原本的便利貼" }));
  const toast = page.getByRole("status").filter({ hasText: "Claude 提議了 2 處修改，還沒有改這個白板" });
  await visible(toast);
  await toast.getByRole("button", { name: "看差異" }).click();
  const bar = page.getByRole("region", { name: "AI 的提議" });
  await visible(bar.getByText("Claude 提議了 2 處修改"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/connector-白板提議.png` });
  equal(await live(), ["原本的便利貼"], "nothing written while it is looked at");
  await bar.getByRole("button", { name: "全部套用" }).click();
  await gone(bar);
  await eventually(live, ["Claude 提議加的", "Claude 提議改的"], "applied: both are on the board");
  await visible(page.locator(".card", { hasText: "Claude 提議加的" }));

  // C4. a 心智圖: branches proposed, drawn on the map as added, there once applied
  const map = await callJson(mcp, "create_space", { name: "等同意的心智圖", kind: "mindmap" });
  const tree = await callJson(mcp, "read_space", { space: map.id });
  const grown = await callJson(mcp, "add_to_mindmap", { space: map.id, parent: tree.root.id, nodes: [{ text: "Claude 提議的分支" }] });
  equal(grown.proposed, true, "add_to_mindmap proposes");
  const nodes = async () => ((await getElements(h, map.id)) as { text: string; deleted?: boolean }[]).filter((e) => !e.deleted).map((e) => e.text).sort();
  equal(await nodes(), ["等同意的心智圖"], "the map is as it was");
  equal((await callJson(mcp, "read_space", { space: map.id })).root.children.map((c: { text: string }) => c.text), ["Claude 提議的分支"], "read_space: as proposed");
  await page.goto(`${h.baseUrl}/s/${map.id}`);
  const waits = page.getByRole("status").filter({ hasText: "Claude 提議了 1 處修改，還沒有改這個白板" });
  await visible(waits);
  await waits.getByRole("button", { name: "看差異" }).click();
  const node = page.locator(".mind-node", { hasText: "Claude 提議的分支" });
  await visible(node);
  await eventually(() => node.first().evaluate((el) => getComputedStyle(el, "::before").content), '"+"', "drawn as added");
  await page.getByRole("region", { name: "AI 的提議" }).getByRole("button", { name: "全部套用" }).click();
  await eventually(nodes, ["Claude 提議的分支", "等同意的心智圖"], "applied: the branch is on the map");
  equal(await waitingFor(h), [], "nothing waits at the end");
}

/** the library (素材庫): a database (a box with "DB" bound in it and a top, grouped), a stick figure of lines, an image */
const LIBRARY = [
  { id: "lib-db", name: "資料庫", status: "unpublished", created: 1, elements: [
    { id: "box", type: "rectangle", x: 0, y: 30, width: 160, height: 120, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 1, version: 3, versionNonce: 1, index: "a0",
      isDeleted: false, groupIds: ["g"], frameId: null, boundElements: [{ id: "label", type: "text" }], updated: 1, link: null, locked: false },
    { id: "label", type: "text", x: 60, y: 77, width: 40, height: 25, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 2, version: 3, versionNonce: 2, index: "a1",
      isDeleted: false, groupIds: ["g"], frameId: null, boundElements: null, updated: 1, link: null, locked: false,
      text: "DB", originalText: "DB", fontSize: 20, fontFamily: 5, textAlign: "center", verticalAlign: "middle", containerId: "box", autoResize: true, lineHeight: 1.25 },
    { id: "top", type: "ellipse", x: 0, y: 0, width: 160, height: 60, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 3, version: 3, versionNonce: 3, index: "a2",
      isDeleted: false, groupIds: ["g"], frameId: null, boundElements: null, updated: 1, link: null, locked: false },
  ] },
  { id: "lib-fig", status: "published", created: 2, elements: [
    { id: "body", type: "line", x: 30, y: 0, width: 0, height: 80, points: [[0, 0], [0, 80]], angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
      fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 4, version: 1, versionNonce: 4, index: "a0",
      isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false, lastCommittedPoint: null, startBinding: null,
      endBinding: null, startArrowhead: null, endArrowhead: null },
    { id: "arms", type: "line", x: 0, y: 30, width: 60, height: 0, points: [[0, 0], [60, 0]], angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
      fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 5, version: 1, versionNonce: 5, index: "a1",
      isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false, lastCommittedPoint: null, startBinding: null,
      endBinding: null, startArrowhead: null, endArrowhead: null },
  ] },
  { id: "lib-shot", name: "截圖", status: "unpublished", created: 3, elements: [
    { id: "pic", type: "image", x: 0, y: 0, width: 100, height: 100, fileId: "nofile", isDeleted: false, groupIds: [], frameId: null },
  ] },
];

/**
 * items of the library placed by Claude (docs/superpowers/specs/2026-11-19-library-items-cli-mcp-design.md): listed
 * and filtered, placed where asked and bound to by an arrow, again with new ids, beside the rest when no place is
 * given; on the canvas a click picks the whole item and a drag moves all of it. What cannot be placed writes nothing
 */
async function libraryItems(h: Harness, mcp: Client, page: Page) {
  // 1. listing: what each is; the image one cannot be placed; a word picks the database
  const listed = await callJson(mcp, "list_library", {});
  equal(listed.items.map((i: { id: string; name: string | null; placeable: boolean }) => [i.id, i.name, i.placeable]),
    [["lib-db", "資料庫", true], ["lib-fig", null, true], ["lib-shot", "截圖", false]], "list_library");
  equal(listed.items[0].texts, ["DB"], "the words in an item");
  equal((await callJson(mcp, "list_library", { query: "db" })).items.map((i: { id: string }) => i.id), ["lib-db"], "list_library with a word");

  // 2–3. placed at (400, 100) by name with an arrow from a sticky to it; again by id: new ids
  const space = await callJson(mcp, "create_space", { name: "Claude 的架構圖" });
  const added = await callJson(mcp, "add_to_space", { space: space.id, items: [
    { type: "library", ref: "db", item: "資料庫", x: 400, y: 100 },
    { type: "sticky", ref: "n", text: "服務 API", x: 0, y: 100 },
    { type: "arrow", from: "n", to: "db" },
    { type: "library", item: "lib-db", x: 400, y: 450 },
  ] });
  const [first, sticky, arrow, second] = added.created as { id: string; ids?: string[] }[];
  equal(second!.ids!.some((id) => first!.ids!.includes(id)), false, "the second database has its own ids");
  const read = await callJson(mcp, "read_space", { space: space.id });
  const byId = new Map<string, any>(read.elements.map((e: { id: string }) => [e.id, e]));
  // the label bound in the box reads as the box's
  equal(byId.has(first!.ids![1]!), false, "the label is not an element of its own");
  const placed = [first!.ids![0]!, first!.ids![2]!].map((id) => byId.get(id));
  equal(placed.map((e) => [e.shapeType, e.x, e.y, e.label]), [["rectangle", 400, 130, "DB"], ["ellipse", 400, 100, undefined]], "read_space: where the database is");
  equal(new Set(placed.map((e) => e.group)).size, 1, "one group");
  equal([byId.get(arrow!.id).from, byId.get(arrow!.id).to], [sticky!.id, first!.ids![0]], "the arrow joins the sticky and the box");

  // 5. the figure with no place goes to the right of everything, all of it
  const fig = (await callJson(mcp, "add_to_space", { space: space.id, items: [{ type: "library", item: "lib-fig" }] })).created[0] as { ids: string[] };
  const after = new Map<string, any>((await callJson(mcp, "read_space", { space: space.id })).elements.map((e: { id: string }) => [e.id, e]));
  equal(fig.ids.map((id) => after.get(id).x), [670, 640], "the figure beside the databases (their right edge is 560, then the gap)");

  // 6. what cannot be placed writes nothing
  const raw = async () => (await (await h.api(`/api/spaces/${space.id}/elements`)).json()) as { revision: number; elements: { id: string; data: any }[] };
  const revision = (await raw()).revision;
  for (const items of [
    [{ type: "library", item: "截圖", x: 0, y: 0 }],
    [{ type: "library", item: "沒有這個素材", x: 0, y: 0 }],
    [{ type: "library", ref: "f", item: "lib-fig", x: 0, y: 800 }, { type: "arrow", from: sticky!.id, to: "f" }],
  ]) {
    const r = await mcp.callTool({ name: "add_to_space", arguments: { space: space.id, items } });
    equal(r.isError, true, `refused: ${JSON.stringify(items[0])}`);
  }
  equal((await raw()).revision, revision, "nothing written by what was refused");

  // 4. on the canvas: both databases drawn ("DB" in its box), a click on one picks all of it and a drag moves it all
  await page.goto(`${h.baseUrl}/s/${space.id}`);
  const note = page.locator(".card", { hasText: "服務 API" });
  await visible(note);
  const box = await settledBox(page, note);
  const scale = box.width / 200;
  const screen = (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + (y - 100) * scale });
  const was = new Map((await raw()).elements.map((e) => [e.id, e.data]));
  const from = screen(420, 200); // inside the first database's box, away from its label
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + i * 10, from.y + i * 5);
  await page.mouse.up();
  const ids = first!.ids!;
  await eventually(async () => {
    const now = new Map((await raw()).elements.map((e) => [e.id, e.data]));
    const moved = ids.map((id) => now.get(id).x - was.get(id).x);
    return moved.map((dx) => dx > 0 && dx === moved[0]);
  }, [true, true, true], "the whole database moved together");
  const now = new Map((await raw()).elements.map((e) => [e.id, e.data]));
  equal(second!.ids!.map((id) => now.get(id).x === was.get(id).x), [true, true, true], "the other database stayed");
  equal(now.get(ids[1]!).containerId, ids[0], "the label is still in its box");
}

/** Excalidraw's own elements drawn by Claude, as read_space gives them back (cases 1–2 of docs/superpowers/specs/2026-11-19-native-elements-images-cli-mcp-design.md) */
async function nativeElements(mcp: Client) {
  // 1. everything at once, read back by name
  const space = await callJson(mcp, "create_space", { name: "Claude 的流程圖" });
  const added = await callJson(mcp, "add_to_space", { space: space.id, items: [
    { type: "sticky", text: "定位用", x: 0, y: -300 },
    { type: "shape", ref: "r", shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "開始", fill: "blue" },
    { type: "shape", ref: "d", shape: "diamond", x: 400, y: 0, width: 200, height: 120, label: "要繼續嗎" },
    { type: "shape", shape: "ellipse", x: 700, y: 0 },
    { type: "text", text: "紅色的提醒", x: 0, y: 200, color: "red" },
    { type: "line", points: [[0, 300], [150, 350], [300, 300]], arrowhead: "end" },
    { type: "draw", points: [[0, 400], [20, 420], [40, 405], [60, 430]], stroke: "purple" },
    { type: "arrow", from: "r", to: "d", label: "下一步" },
  ] });
  const ids = (added.created as { id: string }[]).map((c) => c.id);
  const [, rect, diamond, ellipse, text, line, draw, arrow] = ids;
  const byId = new Map<string, any>((await callJson(mcp, "read_space", { space: space.id })).elements.map((e: { id: string }) => [e.id, e]));
  equal(byId.size, 8, "eight elements read (the labels are their shapes')");
  equal([byId.get(rect!).shapeType, byId.get(rect!).label, byId.get(rect!).fill], ["rectangle", "開始", "blue"], "the rectangle");
  equal([byId.get(diamond!).shapeType, byId.get(diamond!).label], ["diamond", "要繼續嗎"], "the diamond");
  equal([byId.get(ellipse!).shapeType, byId.get(ellipse!).width, byId.get(ellipse!).height], ["ellipse", 160, 100], "the ellipse");
  equal([byId.get(text!).shapeType, byId.get(text!).text, byId.get(text!).stroke], ["text", "紅色的提醒", "red"], "the text");
  equal([byId.get(line!).points, byId.get(line!).arrowhead], [[[0, 300], [150, 350], [300, 300]], "end"], "the line");
  equal([byId.get(draw!).shapeType, byId.get(draw!).stroke], ["freedraw", "purple"], "the drawing");
  equal([byId.get(arrow!).from, byId.get(arrow!).to, byId.get(arrow!).label], [rect, diamond, "下一步"], "the arrow");

  // 2. update_card changes the label and the text (how the canvas takes such elements is in the cli scenario)
  const read = new Map<string, any>((await callJson(mcp, "read_space", { space: space.id })).elements.map((e: { id: string }) => [e.id, e]));
  await callJson(mcp, "update_card", { space: space.id, id: rect, version: read.get(rect!).version, label: "新的開始" });
  await callJson(mcp, "update_card", { space: space.id, id: text, version: read.get(text!).version, text: "改過的提醒" });
  const after = new Map<string, any>((await callJson(mcp, "read_space", { space: space.id })).elements.map((e: { id: string }) => [e.id, e]));
  equal([after.get(rect!).label, after.get(text!).text], ["新的開始", "改過的提醒"], "read_space after update_card");
}

/** images Claude uploads: on a whiteboard and in a note (cases 3–4) */
async function images(h: Harness, mcp: Client, page: Page, pngUrl: string) {
  // 3. an SVG drawn as an image, placed on a whiteboard; and one fetched by its address
  const filesBefore = storedFiles(h);
  const svg = await callJson(mcp, "upload_image", { svg: SVG, title: "紅點" });
  equal([svg.width, svg.height, svg.markdown], [240, 120, `![紅點](/api/files/${svg.id}/display)`], "upload_image from an SVG");
  equal(storedFiles(h), filesBefore + 2, "the image is stored in this run's own folder (display and thumb)");
  const fetched = await callJson(mcp, "upload_image", { url: pngUrl });
  equal([fetched.width, fetched.height], [1, 1], "upload_image from an address");
  const space = await callJson(mcp, "create_space", { name: "Claude 的圖片" });
  await callJson(mcp, "add_to_space", { space: space.id, items: [{ type: "image", image: svg.id, title: "紅點", x: 0, y: 0 }] });
  const shown = page.waitForResponse((r) => r.url().includes(`/api/files/${svg.id}/display`));
  await page.goto(`${h.baseUrl}/s/${space.id}`);
  equal((await shown).status(), 200, "the canvas loads the uploaded image");

  // 4. in a note: the reader shows it (a visitor gets no file: privacy)
  const note = await callJson(mcp, "create_note", { title: "Claude 的圖文筆記", body: `看這張圖：\n\n${svg.markdown}\n` });
  await page.goto(`${h.baseUrl}/read/${note.id}`);
  const img = page.locator(`.article-read img[src="/api/files/${svg.id}/display"]`);
  await visible(img);
  await eventually(async () => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), true, "the note's image loaded");

  // a 互動頁 (a skill's HTML): uploaded, placed on a whiteboard with the image as its cover, read back, framed on start
  const html = '<!doctype html><title>Claude 的圖表</title><p id="x">還沒跑</p><script>document.getElementById("x").textContent = "圖表跑了";</script>';
  const pagesBefore = storedPages(h);
  const page1 = await callJson(mcp, "upload_page", { html });
  equal([page1.title, page1.markdown], ["Claude 的圖表", `![Claude 的圖表](/api/pages/${page1.id})`], "upload_page");
  equal(storedPages(h), pagesBefore + 1, "the 互動頁 is stored in this run's own folder");
  await callJson(mcp, "add_to_space", { space: space.id, items: [{ type: "page", page: page1.id, cover: svg.id, x: 800, y: 0 }] });
  const listed = (await callJson(mcp, "read_space", { space: space.id })).elements.filter((e: { kind: string }) => e.kind === "page");
  equal(listed.map((e: { page: string; title: string; cover?: string }) => [e.page, e.title, e.cover]), [[page1.id, "Claude 的圖表", svg.id]], "read_space lists the page card");
  const unknown = await mcp.callTool({ name: "add_to_space", arguments: { space: space.id, items: [{ type: "page", page: "nopagewiththisid", x: 0, y: 900 }] } });
  equal(unknown.isError, true, "a page that is not there is not placed");
  await page.goto(`${h.baseUrl}/s/${space.id}`);
  const pageCard = page.locator(".embed.page-card", { hasText: "Claude 的圖表" });
  await visible(pageCard.locator(`img[src="/api/files/${svg.id}/thumb"]`));
  await pageCard.getByRole("button", { name: "開始" }).click();
  await visible(page.frameLocator(".page-card iframe").getByText("圖表跑了"));
}

/** gets a code now and checks, once it is more than a minute old, that it is no longer good */
async function connectLater(h: Harness) {
  const { body: client } = await registerClaude(h);
  const cookie = await ownerCookie(h);
  const allowed = await fetch(`${h.baseUrl}/api/oauth/authorize`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ ...Object.fromEntries(authorizeQuery(h, client.client_id)), decision: "allow" }),
  });
  const code = new URL((await allowed.json()).redirect).searchParams.get("code")!;
  const madeAt = Date.now();
  return async () => {
    const wait = madeAt + 61_000 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const late = await oauthToken(h, { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, code_verifier: PKCE_VERIFIER, client_id: client.client_id });
    equal([late.status, late.body.error], [400, "invalid_grant"], "a code more than a minute old");
  };
}

/** a tool's answer: the JSON, or the refusal's words (refused: true) */
async function call(client: Client, name: string, args: Record<string, unknown>) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text: string }[])[0]!.text;
  if (r.isError) return { refused: true as const, text };
  return JSON.parse(text);
}
async function must(client: Client, name: string, args: Record<string, unknown>) {
  const said = await call(client, name, args);
  if (said?.refused) throw new Error(`${name}: ${said.text}`);
  return said;
}
const refusedWith = (said: { refused?: true; text?: string }, words: string, what: string) => {
  if (!said?.refused || !said.text!.includes(words)) throw new Error(`${what}: expected a refusal with ${words}, got ${JSON.stringify(said)}`);
};

/** rectangles foliate-js draws over an EPUB's words in a colour */
const epubMarks = (page: Page, fill: string) => page.locator("foliate-view").evaluate((el, f) => {
  const svg = (el as HTMLElement & { renderer?: { getContents(): { overlayer?: { element: SVGElement } }[] } }).renderer?.getContents()[0]?.overlayer?.element;
  return svg ? svg.querySelectorAll(`g[fill="${f}"] rect`).length : 0;
}, fill);

/**
 * The 書庫 and 畫線 for the Claude connector (docs/superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md):
 * Claude reads a book, highlights sentences in it (drawn in the readers as if the owner had), puts a highlight's card
 * on a board (a proposal, which the owner applies) and mentions highlights from a mind map
 */
async function books(h: Harness) {
  const pdf = await uploadEbook(h, makePdf({ pages: 6, title: "快思慢想", outline: [{ title: "第二部", page: 3 }] }), { title: "快思慢想" });
  const epub = await uploadEbook(h, makeEpub({ title: "思考的藝術", chapters: defaultChapters(3, 12) }), { title: "思考的藝術" });
  const paper = await (await h.api("/api/listed-books", { method: "POST", body: JSON.stringify({ title: "紙本的書" }) })).json();
  const article = await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "讀書筆記", body: "第一段。\n\n系統一很快，系統二很慢。\n\n最後一段。" }) })).json();
  const inboxed = await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "收件匣的", body: "還沒決定要不要留的內容。" }) })).json();

  const writes = await mcpClient(h, (await connectClaude(h, { allowWrite: true })).tokens.access_token);
  const readsOnly = await mcpClient(h, (await connectClaude(h, { allowWrite: false })).tokens.access_token);

  // 1. read_book: a PDF by pages, from a page, by its title; an EPUB by chapters, named; find
  const first = await must(writes, "read_book", { book: "快思慢想" });
  equal({ unit: first.unit, total: first.total, toc: first.toc, pages: first.parts.length, next: first.next, url: first.url },
    { unit: "page", total: 6, toc: [{ title: "第二部", at: 3 }], pages: 6, next: null, url: `${h.baseUrl}/books/${pdf.id}` }, "read_book: a PDF");
  const three = await must(writes, "read_book", { book: pdf.id, from: 3, max: 1000 });
  equal(three.parts[0].n, 3, "read_book from page 3");
  if (!three.parts[0].text.includes("第 3 頁")) throw new Error(`page 3: ${three.parts[0].text}`);
  const chapter = await must(writes, "read_book", { book: "思考的藝術", from: 2, max: 60000 });
  equal([chapter.unit, chapter.total, chapter.parts[0].title], ["chapter", 3, "第 2 章"], "read_book: an EPUB");
  const found = await must(writes, "read_book", { book: epub.id, find: "段落標記3-4" });
  equal(found.matches.map((m: { at: number }) => m.at), [3], "read_book find");

  // 2. a paper book, and a book that is not there, are refused
  refusedWith(await call(writes, "read_book", { book: "紙本的書" }), "沒有電子書檔", "read_book of a paper book");
  refusedWith(await call(writes, "read_book", { book: paper.id }), "沒有電子書檔", "read_book of a paper book by id");
  refusedWith(await call(writes, "read_book", { book: "沒有這本書" }), "找不到書", "read_book of no book");

  // 3. add_highlights in a PDF, an EPUB and an article at once; each is drawn where it is, as if the owner had
  const made = await must(writes, "add_highlights", { highlights: [
    { book: "快思慢想", quote: "標記4。", color: "green" },
    { book: "思考的藝術", quote: "段落標記2-3。", color: "pink" },
    { article: article.id, quote: "系統一很快，系統二很慢。" },
  ] });
  equal(made.map((m: { where?: string; color: string }) => [m.where ?? "", m.color]), [["p.4", "green"], ["第 2 章", "pink"], ["", "yellow"]], "add_highlights: where and colour");
  if (!made.every((m: { mention: string; id: string }) => m.mention.startsWith(`[[${m.id}|`))) throw new Error(`mentions: ${JSON.stringify(made)}`);
  equal((await (await h.api(`/api/articles/${article.id}`)).json()).version, article.version, "the article itself is not changed");

  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(made[0].url);
  await eventually(() => painted(owner, "green"), "標記4。", "drawn in the PDF reader, on page 4");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/connector-books-pdf.png` });
  await owner.goto(made[1].url);
  await eventually(async () => (await epubMarks(owner, "#ec4899")) >= 1, true, "drawn in the EPUB reader");
  await owner.goto(`${h.baseUrl}/read/${article.id}`);
  await eventually(() => painted(owner, "yellow"), "系統一很快，系統二很慢。", "drawn in the article");

  // 4. one quote not in the book refuses the batch: nothing made
  const before = (await highlightsOf(h, pdf.id)).length;
  refusedWith(await call(writes, "add_highlights", { highlights: [
    { book: pdf.id, quote: "標記5。" },
    { book: pdf.id, quote: "書裡沒有的一句話" },
  ] }), "找不到這段字", "add_highlights with a quote not there");
  equal((await highlightsOf(h, pdf.id)).length, before, "nothing made");
  // an inbox article is refused; a paper book's highlight is typed by hand with its source
  refusedWith(await call(writes, "add_highlights", { highlights: [{ article: inboxed.article.id, quote: "還沒決定要不要留的內容。" }] }), "收件匣", "add_highlights in the inbox");
  const typed = await must(writes, "add_highlights", { highlights: [{ source: "紙本的書 p.32", quote: "手打的一句" }] });
  equal([typed[0].source, typed[0].url], ["紙本的書 p.32", `${h.baseUrl}/cards`], "a highlight with its source");

  // 5. a read-only connection reads books and highlights but cannot highlight
  equal((await must(readsOnly, "read_book", { book: pdf.id, find: "標記2" })).matches.length > 0, true, "read-only: read_book");
  equal((await must(readsOnly, "list_highlights", { doc: "快思慢想" })).some((x: { id: string }) => x.id === made[0].id), true, "read-only: list_highlights by title");
  const before2 = (await highlightsOf(h, pdf.id)).length;
  refusedWith(await call(readsOnly, "add_highlights", { highlights: [{ book: pdf.id, quote: "標記5。" }] }), "只能讀", "read-only: add_highlights refused");
  equal((await highlightsOf(h, pdf.id)).length, before2, "read-only: nothing made");

  // 6. add_to_space with a highlight: a proposal; the preview shows its card; applied, the card is there and is the
  // highlight's; the same highlight again is refused; a mind map takes none
  const boardId = await createSpace(h, "畫線整理");
  const proposed = await must(writes, "add_to_space", { space: boardId, items: [{ type: "highlight", highlight: made[0].id, x: 0, y: 0 }] });
  equal(proposed.proposed, true, "add_to_space proposes");
  equal((await getElements(h, boardId)).length, 0, "nothing written yet");
  await owner.goto(`${h.baseUrl}/s/${boardId}`);
  const toast = owner.getByRole("status").filter({ hasText: "提議了 1 處修改" });
  await visible(toast);
  await toast.getByRole("button", { name: "看差異" }).click();
  const preview = owner.getByRole("region", { name: "AI 提議後的白板（預覽）" });
  await visible(preview.locator(".card", { hasText: "標記4" }));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/connector-books-proposal.png` });
  await owner.getByRole("region", { name: "AI 的提議" }).getByRole("button", { name: "全部套用" }).click();
  await eventually(async () => (await getElements(h, boardId)).filter((e) => e.kind === "quote").map((e) => e.cardId), [made[0].id], "applied: the highlight's card");
  // on the board itself, once the preview is gone: still the highlight's card (not taken for a copy of one, which
  // becomes a sticky), and nothing written over it
  await preview.waitFor({ state: "detached" });
  await visible(owner.locator(".card.quote", { hasText: "標記4" }));
  await owner.waitForTimeout(1500);
  equal(await owner.locator(".card.quote", { hasText: "標記4" }).count(), 1, "it stays the highlight's card");
  equal(await owner.getByText("這個白板有新的變更").count(), 0, "no notice of someone else's change");
  const placed = await highlightsOf(h, pdf.id);
  equal(placed.find((x) => x.highlight.id === made[0].id)?.placements.map((p) => p.spaceId), [boardId], "the highlight lists the board");
  refusedWith(await call(writes, "add_to_space", { space: boardId, items: [{ type: "highlight", highlight: made[0].id, x: 400, y: 0 }] }), "只放一張", "the same highlight again");
  const map = await must(writes, "create_space", { name: "快思慢想的心智圖", kind: "mindmap" });
  refusedWith(await call(writes, "add_to_space", { space: map.id, items: [{ type: "highlight", highlight: made[0].id }] }), "add_to_mindmap", "a mind map takes no card");

  // 7. a mind map node mentioning a highlight: its link opens the book where the highlight is
  const tree = await must(writes, "read_space", { space: map.id });
  await must(writes, "add_to_mindmap", { space: map.id, parent: tree.root.id, nodes: [{ text: `定錨 ${made[0].mention}` }] });
  for (const p of ((await (await h.api("/api/proposals")).json()).waiting as { id: string; scopeId: string }[]).filter((x) => x.scopeId === map.id)) {
    equal((await h.api(`/api/spaces/${p.scopeId}/ai/proposals/${p.id}/apply`, { method: "POST", body: "{}" })).status, 200, "the branch applied");
  }
  await owner.goto(`${h.baseUrl}/s/${map.id}`);
  // (the node is drawn before its mention's name is read, which moves the link)
  await visible(owner.locator(".mind-node a.mention", { hasText: "快思慢想 p.4" }));
  await owner.locator(".mind-node", { hasText: "定錨" }).locator("a.mention").click();
  await owner.waitForURL((u) => u.pathname === `/books/${pdf.id}`);
  await eventually(() => painted(owner, "green"), "標記4。", "the book opens where the highlight is");
  await owner.close();
  await writes.close();
  await readsOnly.close();
}
