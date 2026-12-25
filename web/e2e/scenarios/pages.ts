import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FrameLocator } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";
import { createSpace } from "../fixtures";
import { caretToEnd } from "../keys";

// 互動頁 (docs/superpowers/specs/2026-11-21-interactive-pages-design.md): a skill's self-contained HTML, uploaded
// with the CLI, placed on a space and in an article; its scripts run, sandboxed, and reach nothing of the site's

const dir = mkdtempSync(join(tmpdir(), "e2e-pages-"));
const write = (name: string, content: string | Buffer) => { const p = join(dir, name); writeFileSync(p, content); return p; };

/**
 * A page like Anatomy makes: an inline module script and a WebGL canvas. It writes what it may and may not do
 * into its own DOM, for the test to read: the site's cookie, the site's API, the page above it, the network.
 */
const PROBE = `<!doctype html>
<html><head><meta charset="utf-8"><title>引擎剖面</title>
<style>body{font:14px sans-serif;margin:8px}</style></head>
<body>
<h1>引擎剖面</h1>
<canvas id="gl" width="120" height="80"></canvas>
<ul>
  <li id="ran">還沒跑</li><li id="origin"></li><li id="cookie"></li><li id="parent"></li>
  <li id="site">…</li><li id="outside">…</li><li id="gl-state"></li><li id="csp">CSP 沒擋</li>
</ul>
<script type="module">
  const say = (id, text) => { document.getElementById(id).textContent = text; };
  const csp = [];
  document.addEventListener("securitypolicyviolation", (e) => { csp.push(e.blockedURI); say("csp", "CSP 擋了 " + csp.join(" ")); });
  const tryIt = (f) => { try { return "可以：" + f(); } catch (e) { return "擋下：" + e.name; } };
  say("ran", "script 跑了");
  say("origin", "origin " + self.origin);
  say("cookie", "cookie " + tryIt(() => document.cookie));
  say("parent", "parent " + tryIt(() => parent.document.title));
  const gl = document.getElementById("gl").getContext("webgl");
  if (gl) { gl.clearColor(0.2, 0.5, 0.8, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  say("gl-state", gl ? "webgl 有" : "webgl 沒有");
  const reach = async (id, url) => {
    try { const r = await fetch(url); say(id, id + " 可以：" + r.status); }
    catch (e) { say(id, id + " 擋下：" + e.name); }
  };
  reach("site", "/api/spaces");
  reach("outside", "https://example.com/");
</script>
</body></html>`;

/** the probe page's answers, once its fetches are done */
async function answers(frame: Pick<FrameLocator, "locator" | "getByText">) {
  await visible(frame.getByText("script 跑了"));
  await eventually(async () => (await frame.locator("#site").textContent())?.includes("：") ?? false, true, "the site fetch settled");
  await eventually(async () => (await frame.locator("#outside").textContent())?.includes("：") ?? false, true, "the outside fetch settled");
  const text = async (id: string) => (await frame.locator(`#${id}`).textContent()) ?? "";
  return {
    origin: await text("origin"), cookie: await text("cookie"), parent: await text("parent"),
    site: await text("site"), outside: await text("outside"), csp: await eventuallyText(frame, "csp"),
  };
}

/** violations are reported a moment after the fetch fails */
async function eventuallyText(frame: Pick<FrameLocator, "locator">, id: string) {
  await eventually(async () => (await frame.locator(`#${id}`).textContent())?.includes("example.com") ?? false, true, "the CSP report");
  return (await frame.locator(`#${id}`).textContent()) ?? "";
}

function sandboxed(a: Awaited<ReturnType<typeof answers>>, where: string) {
  equal(a.origin, "origin null", `${where}: an opaque origin`);
  equal(a.cookie.startsWith("cookie 擋下"), true, `${where}: no cookie (${a.cookie})`);
  equal(a.site.startsWith("site 擋下"), true, `${where}: the site's API unreachable (${a.site})`);
  equal(a.outside.startsWith("outside 擋下"), true, `${where}: no network (${a.outside})`);
  equal(a.csp.includes("example.com") && a.csp.includes("/api/spaces"), true, `${where}: the CSP is what blocks both (${a.csp})`);
}

async function think(h: Harness, args: string[], stdin?: string) {
  const r = await h.think(args, { stdin });
  if (r.code !== 0) throw new Error(`think ${args.join(" ")} failed (${r.code}): ${r.stderr}`);
  return r.json;
}

export async function run(h: Harness) {
  // 1. the CLI uploads the page and places it: only a cover until 開始, then the script runs
  const file = write("engine.html", PROBE);
  const uploaded = await think(h, ["page", "upload", file]);
  equal([uploaded.title, uploaded.existing, uploaded.markdown], ["引擎剖面", false, `![引擎剖面](/api/pages/${uploaded.id})`], "the upload");
  const again = await think(h, ["page", "upload", file, "--title", "別的名字"]);
  equal([again.id, again.existing, again.title], [uploaded.id, true, "引擎剖面"], "the same file is kept once");

  const space = await createSpace(h, "有互動頁的白板");
  await think(h, ["apply", space, "-"], JSON.stringify([{ op: "add", type: "page", page: uploaded.id, x: 0, y: 0 }]));
  const listed = (await think(h, ["read", space])).elements.filter((e: any) => e.kind === "page");
  equal(listed.map((e: any) => [e.page, e.title]), [[uploaded.id, "引擎剖面"]], "think read lists the page card");

  const owner = await h.newPage({ loggedIn: true });
  const framed: string[] = [];
  owner.on("request", (r) => { if (r.url().includes(`/api/pages/${uploaded.id}`) && r.method() === "GET") framed.push(r.url()); });
  await owner.goto(`${h.baseUrl}/s/${space}`);
  const card = owner.locator(".embed.page-card");
  await visible(card.getByText("引擎剖面"));
  await owner.waitForTimeout(500);
  equal(await owner.locator(".page-card iframe").count(), 0, "no frame before 開始");
  equal(framed.length, 0, "the page is not loaded before 開始");
  await card.getByRole("button", { name: "開始" }).click();
  const frame = owner.frameLocator(".page-card iframe");
  equal(await owner.locator(".page-card iframe").getAttribute("sandbox"), "allow-scripts", "framed without allow-same-origin");

  // 2. inside, it reaches nothing of the site's and nothing outside
  const inCard = await answers(frame);
  sandboxed(inCard, "on the canvas");
  equal(inCard.parent.startsWith("parent 擋下"), true, `on the canvas: no parent.document (${inCard.parent})`);
  await card.getByRole("button", { name: "收起" }).click();
  await gone(owner.locator(".page-card iframe"));

  // 3. opened at its own address, it is just as sandboxed (the response's own CSP)
  const direct = await h.newPage({ loggedIn: true });
  const res = await direct.goto(`${h.baseUrl}/api/pages/${uploaded.id}`);
  equal(res?.headers()["content-security-policy"]?.startsWith("sandbox allow-scripts;"), true, "the page's CSP sandboxes it");
  const alone = await answers(direct);
  sandboxed(alone, "at its own address");

  // 5. in an article: a frame in the reading view and in the editor, still there after saving and reopening
  const article = (await (await h.api("/api/articles", {
    method: "POST", body: JSON.stringify({ title: "有互動頁的文章", body: `第一段\n\n${uploaded.markdown}\n\n最後一段` }),
  })).json()).id as string;
  await owner.goto(`${h.baseUrl}/read/${article}`);
  const readFrame = owner.locator(`.article-read iframe.article-page[src="/api/pages/${uploaded.id}"]`);
  await visible(readFrame);
  equal(await readFrame.getAttribute("sandbox"), "allow-scripts", "the article's frame is sandboxed");
  await visible(owner.frameLocator(".article-read iframe.article-page").getByText("script 跑了"));
  await owner.getByRole("button", { name: "編輯", exact: true }).click();
  await visible(owner.locator(`.article-body-editing iframe[src="/api/pages/${uploaded.id}"]`));
  await owner.locator(".article-body-editing .ProseMirror").getByText("最後一段").click();
  await caretToEnd(owner, owner.locator(".article-body-editing .ProseMirror"));
  await owner.keyboard.type("補一句");
  await owner.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
  await eventually(async () => ((await (await h.api(`/api/articles/${article}`)).json()).body as string).includes("補一句"), true, "saved");
  const body = (await (await h.api(`/api/articles/${article}`)).json()).body as string;
  equal(body.includes(`(/api/pages/${uploaded.id})`), true, "the page stays in the saved markdown");
  await owner.getByRole("button", { name: "完成" }).click();
  await owner.reload();
  await visible(owner.locator(`.article-read iframe.article-page[src="/api/pages/${uploaded.id}"]`));

  //    written with the CLI, a local .html is uploaded first (the same file: the same 互動頁)
  write("note.md", "看這張圖：\n\n![剖面](./engine.html)\n");
  const cliArticle = await think(h, ["article", "create", "CLI 寫的互動頁文章", "--file", join(dir, "note.md")]);
  const cliBody = cliArticle.article.body as string;
  equal(cliBody.includes(`![剖面](/api/pages/${uploaded.id})`), true, `the CLI put the page in (${cliBody})`);

  //    an iframe that is not a page is not kept
  const other = (await (await h.api("/api/articles", {
    method: "POST", body: JSON.stringify({ title: "夾帶 iframe", body: '前\n\n<iframe src="https://example.com/"></iframe>\n\n後' }),
  })).json()).id as string;
  await owner.goto(`${h.baseUrl}/read/${other}`);
  await visible(owner.locator(".article-read").getByText("後"));
  equal(await owner.locator(".article-read iframe").count(), 0, "another iframe is dropped");

  // 7. too big, or not HTML: refused
  const upload = (body: Buffer) => h.api("/api/pages", { method: "POST", body: new Uint8Array(body), headers: { "content-type": "text/html" } });
  const big = await upload(Buffer.concat([Buffer.from("<html>"), Buffer.alloc(5_000_001, 0x61)]));
  equal([big.status, (await big.json()).error], [413, "too_large"], "over 5 MB");
  const png = await upload(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  equal([png.status, (await png.json()).error], [415, "not_html"], "not HTML");
  const cli = await h.think(["page", "upload", write("notes.txt", "just words")]);
  equal(cli.code !== 0 && cli.stderr.includes("不是 HTML"), true, `the CLI says it is not HTML (${cli.stderr})`);

  //    a card whose page is gone reads 找不到這個互動頁, and has no 開始
  await think(h, ["apply", space, "-"], JSON.stringify([{ op: "add", type: "page", page: uploaded.id, title: "不見的頁", x: 800, y: 0 }]));
  const els = (await (await h.api(`/api/spaces/${space}/elements`)).json()).elements as any[];
  const second = els.find((e) => e.kind === "page" && e.data.customData.title === "不見的頁");
  const saved = await h.api(`/api/spaces/${space}/elements`, {
    method: "PUT",
    body: JSON.stringify({ upserts: [{ id: second.id, kind: "page", text: second.text, base: second.version, data: { ...second.data, customData: { ...second.data.customData, page: "nopagewiththisid0000000" } } }], deletes: [] }),
  });
  const result = await saved.json();
  equal([saved.status, result.conflicts?.length ?? 0], [200, 0], "a card pointing at no page can be saved");
  await owner.goto(`${h.baseUrl}/s/${space}`);
  const gonePage = owner.locator(".embed.page-card", { hasText: "不見的頁" });
  await gonePage.getByRole("button", { name: "開始" }).click();
  await visible(gonePage.getByText("找不到這個互動頁"));
  equal(await gonePage.getByRole("button", { name: "開始" }).count(), 0, "nothing to start");
}
