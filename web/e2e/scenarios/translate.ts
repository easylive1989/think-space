import { equal, eventually, nextDialog, visible } from "../assert";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * AI translation, only in the inbox (2026-11-24): the Claude API key set on 設定 (kept in this browser alone, sent with
 * the request that translates), an inbox article translated in the background from where it is read or from its card,
 * the translation then replacing it (title and body; no original kept); a translation made elsewhere, uploaded with the
 * CLI, replacing it the same way; translated again. 文件 has no 翻譯. The server talks to a fake Claude API.
 */
export async function run(h: Harness) {
  const paragraphs = Array.from({ length: 4 }, (_, i) => `Paragraph ${i + 1}: ${"thinking slow and fast ".repeat(330)}`);
  const body = `## Introduction\n\nSee \`code\`, $\\sqrt{a}$ and https://example.com/x.\n\n${paragraphs.join("\n\n")}`;
  const send = async (title: string, text: string) =>
    ((await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title, body: text }) })).json()) as { article: { id: string } }).article.id;
  const id = await send("Thinking", body);

  // 文件 has no 翻譯, on a wide screen or under ⋯ on a phone
  const note = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "自己的筆記", body: "寫給自己。" }) })).json()).id as string;
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read/${note}`);
  await visible(page.getByRole("heading", { name: "自己的筆記", level: 1 }));
  equal(await page.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "翻譯 in 文件");
  await page.getByRole("button", { name: "更多動作" }).click();
  await visible(page.getByRole("menuitem", { name: "來源網址…" }));
  equal(await page.getByRole("menuitem", { name: "翻譯成中文" }).count(), 0, "翻譯成中文 in 文件");
  await page.keyboard.press("Escape");
  const refused = await h.api(`/api/articles/${note}/translate`, { method: "POST" });
  equal([refused.status, (await refused.json()).error], [409, "not_in_inbox"], "the server translates nothing of 文件");

  await page.goto(`${h.baseUrl}/inbox/read/${id}`);
  await visible(page.getByRole("heading", { name: "Thinking", level: 1 }));

  // no key in this browser yet: the reader says where to set one
  await page.getByRole("button", { name: "翻譯", exact: true }).click();
  await visible(page.getByRole("alert").getByText("這台裝置還沒設 key", { exact: false }));
  await page.getByRole("alert").getByRole("link", { name: "到設定", exact: true }).click();

  await page.waitForURL(`${h.baseUrl}/settings/ai`);

  // 設定: the key is kept in this browser, not on the server (a wrong key, and how a kept one is shown: scenario ai-keys)
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await page.getByLabel("翻譯的模型", { exact: true }).selectOption("anthropic/claude-haiku-5-5");
  await page.getByRole("group", { name: "翻譯的 effort" }).getByRole("button", { name: "high", exact: true }).click();
  await eventually(async () => (await (await h.api("/api/settings/ai")).json()).effort, "high", "effort saved");
  const settings = await (await h.api("/api/settings/ai")).text();
  equal(settings.includes(FAKE_CLAUDE_KEY), false, "the key is never sent back");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/translate-settings.png` });

  // a tab opened before a deploy asks for the key helpers by their old chunk name, which the new build does not have:
  // nothing starts, and the reader says the site was updated and offers to reload (not 「請稍後再試」)
  const short = await send("Short", "One line.");
  const OLD_CHUNK = "**/assets/browser-keys-*.js";
  await page.route(OLD_CHUNK, (r) => r.fulfill({ status: 404, contentType: "text/plain", body: "not found" }));
  const askedBefore = h.claude.requests.length;
  for (const which of [short, id]) { // a short one starts at once; a long one looks for the key before asking
    await page.goto(`${h.baseUrl}/inbox/read/${which}`);
    await page.getByRole("button", { name: "翻譯", exact: true }).click();
    await visible(page.getByRole("alert").getByText("網站已經更新了，請重新整理頁面再試一次。"));
    equal(await page.getByText("沒辦法開始翻譯", { exact: false }).count(), 0, "not the vague failure");
  }
  equal(h.claude.requests.length, askedBefore, "nothing was sent to translate");
  equal((await (await h.api(`/api/articles/${short}/translation`)).json()).state, "idle", "no run started");
  await page.unroute(OLD_CHUNK);
  await page.getByRole("alert").getByRole("button", { name: "重新整理" }).click();
  await visible(page.getByRole("heading", { name: "Thinking", level: 1 }));
  equal(await page.getByRole("alert").count(), 0, "reloaded");

  // translate: a long article asks first, with what it may cost; how far it has gone shows while it runs (the fake
  // answers slowly), then the translation is the article
  await page.goto(`${h.baseUrl}/inbox/read/${id}`);
  const asking = nextDialog(page);
  await page.getByRole("button", { name: "翻譯", exact: true }).click();
  equal(await asking, "confirm", "a long article asks before it is translated");
  await visible(page.getByRole("status").getByText(/翻譯中 \d+\/\d+…翻好後中文會取代原文/));
  equal(await page.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "翻譯 while one runs");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/translate-running.png` });
  await visible(page.getByRole("heading", { name: "譯：Thinking", level: 1 }));
  await visible(page.locator(".article-body").getByText("譯：Introduction"));
  equal(await page.locator(".article-body code").first().textContent(), "code", "code is left as it was");
  // a formula (文章裡的數學公式) is left as it was too, and drawn
  await visible(page.locator(".article-body .math msqrt"));
  const asked = h.claude.requests.filter((r) => r.messages[0].content.includes("Translate this part"));
  equal(asked.length > 1, true, "a long article goes in parts");
  equal(asked.every((r) => r.model === "claude-haiku-5-5" && r.output_config.effort === "high"), true, "the model and effort chosen");
  equal(asked.some((r) => r.messages[0].content.includes("https://example.com")), false, "addresses are kept out of what is sent");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/translate-done.png` });

  // on the server the article is the translation, an edit (its version bumped), still in the inbox (its thirty days
  // from now), nothing kept beside it; the inbox says it was translated
  const saved = await (await h.api(`/api/inbox/${id}`)).json();
  equal([saved.title, saved.version, "translation" in saved, typeof saved.translatedAt], ["譯：Thinking", 2, false, "number"], "the article replaced");
  equal(saved.body.startsWith("## 譯：Introduction"), true, "its body replaced");
  equal(saved.body.includes("$\\sqrt{a}$"), true, "the formula kept as it was written");
  const listed = (await (await h.api("/api/inbox")).json()) as { id: string; article?: { translatedAt?: number } }[];
  equal(typeof listed.find((i) => i.id === id)?.article?.translatedAt, "number", "listed as translated");

  // a translation made elsewhere, uploaded with the CLI: it replaces the article too; one made from an older version
  // is a conflict, writing nothing
  const read = await h.think(["article", "read", id]);
  equal(read.json.inbox, true, "the CLI reads it in the inbox");
  const up = await h.think(["article", "translation", "set", id, "--base", String(read.json.article.version), "--title", "思考",
    "--stdin"], { stdin: "## 介紹\n\n本機翻的。" });
  equal(up.code, 0, `upload: ${up.stderr}`);
  const stale = await h.think(["article", "translation", "set", id, "--base", String(read.json.article.version), "--stdin"], { stdin: "舊的" });
  equal(stale.code, 3, "an upload from an older version");
  await page.reload();
  await visible(page.getByRole("heading", { name: "思考", level: 1 }));
  await visible(page.locator(".article-body").getByText("本機翻的。"));

  // a phone: 翻譯 is in the bar of actions (of one not translated yet)
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/inbox/read/${short}`);
  await visible(phone.getByRole("heading", { name: "Short", level: 1 }));
  await visible(phone.getByRole("button", { name: "翻譯", exact: true }));
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/translate-phone.png` });

  // from its card in the inbox: the full text is there already, how far it has gone shows on the card, then 已翻譯
  const card = await send("Card", "Short and sweet.");
  await page.goto(`${h.baseUrl}/inbox`);
  const item = page.locator(".inbox-item", { hasText: "Card" });
  await item.getByRole("button", { name: "翻譯", exact: true }).click();
  await visible(item.getByRole("button", { name: "已翻譯" }));
  await visible(item.getByText("譯：Card"));
  equal((await (await h.api(`/api/inbox/${card}`)).json()).title, "譯：Card", "translated from its card");
  // translated once, its card has no 翻譯 any more (after a reload too)
  equal(await item.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "no 翻譯 on a translated card");
  await page.reload();
  await visible(item.getByRole("button", { name: "已翻譯" }));
  equal(await item.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "no 翻譯 on a translated card, reloaded");

  // nor when it is read: an article translated already is not offered 翻譯 again
  await page.goto(`${h.baseUrl}/inbox/read/${id}`);
  await visible(page.getByRole("heading", { name: "思考", level: 1 }));
  equal(await page.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "no 翻譯 once translated");

  // kept in 文件, it is the translation, with no 翻譯 any more
  await page.getByRole("button", { name: "放到文件" }).first().click();
  await page.getByRole("menuitem", { name: "未分類" }).click();
  await page.waitForURL(new RegExp(`/read/${id}$`));
  await visible(page.getByRole("heading", { name: "思考", level: 1 }));
  await eventually(() => page.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "翻譯 once kept");

  // an entry whose page names itself nothing (or with a hashtag first): the full text fetched and translated from its
  // card is named by the entry (or the page), never by its address
  const site = createServer((req, res) => {
    const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;
    if (req.url === "/rss") {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>News</title><link>${at("/")}</link>
        <item><title>Unnamed Page</title><link>${at("/unnamed")}</link><guid>1</guid></item>
        <item><title>Hashtag Entry</title><link>${at("/hashtag")}</link><guid>2</guid></item></channel></rss>`);
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><head>${req.url === "/hashtag" ? "<title>#Hashtag first</title>" : ""}<meta property="og:site_name" content="News"></head>
      <body><article>${"<p>A long enough paragraph of the news to be read as the article itself.</p>".repeat(6)}</article></body></html>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  try {
    const rss = `http://127.0.0.1:${(site.address() as AddressInfo).port}/rss`;
    equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: rss }) })).status, 201, "subscribed");
    for (const [entry, title] of [["Unnamed Page", "譯：Unnamed Page"], ["Hashtag Entry", "譯：#Hashtag first"]] as const) {
      await page.goto(`${h.baseUrl}/inbox`);
      const waiting = page.locator(".inbox-item", { hasText: entry });
      await waiting.getByRole("button", { name: "翻譯", exact: true }).click();
      await visible(waiting.getByRole("button", { name: "已翻譯" }));
      await waiting.locator("a.inbox-title").click();
      await visible(page.getByRole("heading", { name: title, level: 1 }));
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/translate-title-${entry.split(" ")[0]!.toLowerCase()}.png` });
    }
  } finally {
    site.close();
  }
}
