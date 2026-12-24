import type { Page } from "playwright-core";
import sharp from "sharp";
import { equal, eventually, gone, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_AGENT_ONLY_WORDS, FAKE_SEARCH_QUERY, FAKE_SEARCH_TITLE } from "../fake-agent";
import { FAKE_OPENAI_KEY } from "../fake-openai";
import { FAKE_CLOUDFLARE_ACCOUNT, FAKE_CLOUDFLARE_KEY, FAKE_CLOUDFLARE_NARROW_KEY, FAKE_CLOUDFLARE_NARROW_TOKEN, FAKE_CLOUDFLARE_SPENT_KEY, FAKE_CLOUDFLARE_SPENT_TOKEN, FAKE_CLOUDFLARE_TOKEN } from "../fake-cloudflare";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * AI on an article, from 問 AI's one entry (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md; before it, AI
 * 生成's own panel: 2026-11-25-ai-agent-design.md): a new conversation opened on an article is on it, and the (fake)
 * agent proposes edits (2026-12-02-ai-proposals-design.md: nothing is written until 套用). A message that ends with a
 * proposal closes the dialog and the article shows the difference; 套用, 復原這次, 拒絕, a proposal a later message goes
 * on with, one the article outran, the editor locked while it works and its draft saved before a message leaves,
 * conversations (new, pick, delete, listed with the article's name), one taken on from another page, 停止, a phone, the
 * tag taken away (問 AI's own: it only reads), and no way to change an HTML article.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const make = async (title: string, body: string, extra: Record<string, unknown> = {}) =>
    (await json("/api/articles", { method: "POST", body: JSON.stringify({ title, body, ...extra }) })).id as string;
  const stored = async (id: string) => (await json(`/api/articles/${id}`)) as { title: string; body: string; version: number };
  const script = (...tools: unknown[]) => `幫我改 工具：${JSON.stringify(tools)}`;
  const edit = (old: string, now: string) => ({ name: "edit_article", input: { edits: [{ old, new: now }] } });

  const id = await make("筆記", "第一段原本的字。\n\n第二段保持原樣。");
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read/${id}`);
  const ai = aiDialog(page);
  const { dialog, box, proposal, apply } = ai;

  // E9. the article's own bar has no AI button any more: the one ✨ is at the bottom right
  await visible(page.locator(".article-top").getByRole("button", { name: "更多動作" }));
  equal(await page.locator(".article-top").getByRole("button", { name: "AI 生成", exact: true }).count(), 0, "no AI 生成 on the article's bar");

  // A1. no key in this browser: told where to set one, with no box to type in
  await ai.open();
  await visible(dialog.getByText("這台裝置還沒設 key", { exact: false }));
  await visible(dialog.getByRole("link", { name: "到設定" }));
  equal(await box.count(), 0, "no box without a key");
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await page.goto(`${h.baseUrl}/read/${id}`);
  await ai.open();
  await visible(box);
  // a new conversation here is on this article: its tag is on the box, and it says AI may change it
  await visible(dialog.getByRole("list", { name: "指定的" }).getByText("筆記"));
  await visible(dialog.getByRole("heading", { name: "問或請 AI 改這裡" }));

  // E1, P1. a message: the agent only proposes. The dialog makes way and the article shows the difference; nothing is
  // written, here or on the server
  const asked = h.claude.requests.length;
  await ai.say(script(edit("第一段原本的字。", "第一段被 AI 改過了。")));
  await ai.closed();
  await visible(page.locator("del.proposal-old").getByText("第一段原本的字。"));
  await visible(page.locator("ins.proposal-new").getByText("第一段被 AI 改過了。"));
  equal([(await stored(id)).version, (await stored(id)).body], [1, "第一段原本的字。\n\n第二段保持原樣。"], "nothing written before 套用");
  // what was sent: the article's agent, with the message
  equal(h.claude.requests.at(-1).system.includes("你正在幫使用者處理他打開的這篇文章"), true, "the article's agent answered");
  // ✨ again: the same conversation, its card saying what would go (−) and come (+)
  await ai.open();
  await visible(proposal.getByText("提議了 1 處修改，還沒有改"));
  await visible(proposal.locator(".agent-proposal-diff .is-removed").getByText("第一段原本的字。"));
  await visible(proposal.locator(".agent-proposal-diff .is-added").getByText("第一段被 AI 改過了。"));
  equal(await ai.steps(), ["✓ 提議改文章 1 處"], "what it did");
  await visible(dialog.locator(".ask-head").getByText("在《筆記》"));
  equal(await dialog.getByRole("button", { name: "復原這次" }).count(), 0, "nothing to undo before 套用");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-article-proposal.png` });
  // P2 (A2). 套用: written on the server, the page shows the new body by itself and marks it
  await apply.click();
  await visible(dialog.getByText("已套用 1 處修改"));
  equal(await apply.count(), 0, "applied once");
  equal((await stored(id)).body, "第一段被 AI 改過了。\n\n第二段保持原樣。", "written on the server");
  await ai.close();
  await visible(page.locator(".article-body").getByText("第一段被 AI 改過了。"));
  await visible(page.getByRole("status").getByText("AI 改了 1 段"));
  await visible(page.locator(".article-body .ai-changed").getByText("第一段被 AI 改過了。"));
  equal(h.claude.keys.slice(-1), [FAKE_CLAUDE_KEY], "the browser's key went along");
  equal(h.claude.requests.length > asked, true, "the model was asked");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-article.png` });

  // P3 (A3). 復原這次, after 套用: back as it was, on the page too
  await ai.open();
  await dialog.getByRole("button", { name: "復原這次" }).click();
  await visible(dialog.getByText("已復原"));
  equal((await stored(id)).body, "第一段原本的字。\n\n第二段保持原樣。", "undone on the server");
  await ai.close();
  await visible(page.locator(".article-body").getByText("第一段原本的字。"));

  // P4. 拒絕: nothing is written, and the proposal says it was let go
  const untouched = (await stored(id)).version;
  await ai.ask(script(edit("第二段保持原樣。", "第二段不該被改。")));
  await visible(proposal.getByText("提議了 1 處修改，還沒有改"));
  await ai.reject.click();
  await visible(dialog.getByText("已拒絕，沒有改"));
  equal(await apply.count(), 0, "nothing left to apply");
  equal([(await stored(id)).version, (await stored(id)).body], [untouched, "第一段原本的字。\n\n第二段保持原樣。"], "rejected: nothing written");

  // E2 (A4). a question only: answered, nothing proposed, the dialog stays
  const before = (await stored(id)).version;
  await ai.say("只回答");
  await visible(dialog.getByText(FAKE_AGENT_ONLY_WORDS));
  await visible(dialog);
  equal((await stored(id)).version, before, "nothing written");
  // A4b. an answer's formulas are drawn as the article's are
  await ai.say("公式\n回答：臨界值 $t_{\\alpha/2,\\,df}$ 與 $\\sqrt{a}$");
  const formulas = dialog.locator(".ask-reply").last();
  await visible(formulas.locator("span.math[data-math='inline'] math msub"));
  await visible(formulas.locator("span.math[data-math='inline'] math msqrt"));
  equal((await formulas.textContent())?.includes("$"), false, "no formula left as its source");
  // C. searching the web (the provider's own tool) is a step of its own, and its words say what it found; only with
  // 搜尋網路 turned on (2026-12-20): off, the web is not searched on an article either
  const quiet = await ai.ask("搜尋網路 只回答");
  equal(await ai.steps(quiet), [], "off: the web not searched");
  await ai.dialog.getByRole("button", { name: "搜尋網路", exact: true }).click();
  const searched = await ai.ask("搜尋網路 只回答");
  equal(await ai.steps(searched), [`✓ 搜尋了網路：${FAKE_SEARCH_QUERY}`], "the web searched");
  await visible(searched.getByText(`搜尋到：${FAKE_SEARCH_TITLE}`, { exact: false }));
  equal((await stored(id)).version, before, "nothing written");

  // A5, E8. conversations: a new one starts empty; 之前問過的 lists them with the article's name; an old one comes
  // back; a deleted one is gone
  await dialog.getByRole("button", { name: "＋ 新問題" }).click();
  await visible(dialog.getByRole("heading", { name: "問或請 AI 改這裡" }));
  await ai.say("只回答 第二串");
  await visible(dialog.getByText(FAKE_AGENT_ONLY_WORDS));
  await eventually(async () => (await json(`/api/articles/${id}/ai/threads`)).threads.length, 2, "two threads");
  const listed = dialog.getByRole("navigation", { name: "之前問過的" });
  await eventually(() => listed.locator(".ask-thread-place").allTextContents(), ["筆記", "筆記"], "both listed with the article's name");
  await listed.getByRole("button", { name: /^幫我改 工具/ }).first().click();
  await visible(dialog.getByText("已復原"));
  // the first opening after a reload is a new conversation; the ones before are on the left
  await page.reload();
  await ai.open();
  await visible(dialog.getByRole("heading", { name: "問或請 AI 改這裡" }));
  page.once("dialog", (d) => void d.accept());
  await listed.getByRole("button", { name: /「只回答 第二串.*」的選單/ }).click();
  await page.getByRole("menuitem", { name: "刪除" }).click();
  await eventually(async () => (await json(`/api/articles/${id}/ai/threads`)).threads.length, 1, "one thread left");

  // E3. the tag taken away: a conversation of 問 AI's own, which only reads
  await listed.getByRole("button", { name: /^幫我改 工具/ }).waitFor();
  await dialog.getByRole("button", { name: "＋ 新問題" }).click();
  await dialog.getByRole("button", { name: "拿掉「筆記」" }).click();
  await visible(dialog.getByRole("heading", { name: "問你讀過的東西" }));
  const readOnly = await ai.ask(script(edit("第一段原本的字。", "不該被改。")));
  equal(await ai.steps(readOnly), ["✗ 呼叫了不存在的工具 edit_article"], "問 AI has no tool to write");
  equal((await stored(id)).body, "第一段原本的字。\n\n第二段保持原樣。", "nothing written");
  await eventually(async () => (await json("/api/ask/ai/threads")).threads.length, 1, "on 問 AI's own");
  await dialog.getByRole("button", { name: "＋ 新問題" }).click();
  await ai.close();

  // A6. while editing: the draft is saved before the message leaves, the editor is locked while the agent works,
  // 停止 ends it, and a proposal saves, leaves the editor and shows the difference
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  const editor = page.locator(".article-body-editing .ProseMirror");
  await visible(editor);
  // (at the end of the paragraph: pressed, then End, as the owner does)
  await editor.locator("p", { hasText: "第二段保持原樣。" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("我打的字");
  await eventually(async () => (await editor.textContent())?.includes("第二段保持原樣。我打的字"), true, "typed where the cursor is");
  const top = page.locator(".article-top");
  equal(await top.getByRole("button", { name: "編輯", exact: true }).count(), 0, "no 編輯 while editing");
  await visible(top.getByRole("button", { name: "完成", exact: true }));
  await ai.say(`慢慢來 ${script(edit("第一段原本的字。", "編輯中被 AI 改了。"))}`);
  await eventually(async () => (await stored(id)).body.includes("第二段保持原樣。我打的字"), true, "the draft saved first");
  await eventually(() => editor.getAttribute("contenteditable"), "false", "locked while it runs");
  await dialog.getByRole("button", { name: "停止", exact: true }).first().click();
  await visible(dialog.getByText("已停止", { exact: false }));
  await eventually(() => editor.getAttribute("contenteditable"), "true", "unlocked once stopped");
  // (a proposal while editing: saved, the editor left, the difference shown in the article)
  await ai.ask(script(edit("第一段原本的字。", "編輯中被 AI 改了。")));
  await visible(proposal.getByText("提議了 1 處修改，還沒有改"));
  await visible(page.locator("ins.proposal-new").getByText("編輯中被 AI 改了。"));
  equal(await page.locator(".article-body-editing").count(), 0, "the editor is left");
  await apply.click();
  await visible(dialog.getByText("已套用 1 處修改"));
  await ai.close();
  await visible(page.locator(".article-read .article-body").getByText("編輯中被 AI 改了。"));
  await visible(page.locator(".article-read .article-body").getByText("第二段保持原樣。我打的字"));
  equal((await stored(id)).body, "編輯中被 AI 改了。\n\n第二段保持原樣。我打的字", "nothing lost");

  // E7. a conversation of this article's taken on from another page: it still proposes to this article, said in the
  // dialog's head; the proposal waits to be agreed to, and 看差異 goes to the article
  await page.goto(`${h.baseUrl}/books`);
  await ai.open();
  await listed.getByRole("button", { name: /^慢慢來 幫我改 工具/ }).click();
  await visible(dialog.locator(".ask-head").getByText("在《筆記》"));
  await ai.say(script(edit("第二段保持原樣。我打的字", "從書庫提議的。")));
  await visible(proposal.getByText("提議了 1 處修改，還沒有改"));
  await visible(dialog);
  await eventually(async () => ((await json("/api/proposals")).waiting as { id: string }[]).length, 1, "waiting to be agreed to");
  await proposal.getByRole("button", { name: "看差異" }).click();
  await page.waitForURL(`${h.baseUrl}/read/${id}`);
  const strip = page.getByRole("status").filter({ hasText: "還沒有改這篇" });
  await strip.getByRole("button", { name: "看差異" }).click();
  await visible(page.locator("ins.proposal-new").getByText("從書庫提議的。"));
  await page.locator(".proposal-review").getByRole("group", { name: "AI 的提議" }).getByRole("button", { name: "全部拒絕" }).click();
  await gone(page.locator(".proposal-review"));

  // A7. a phone: the dialog from the bottom, and the same: the proposal shown in the article, 套用 big enough to tap
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  await phone.goto(`${h.baseUrl}/read/${id}`);
  const onPhone = aiDialog(phone);
  // (said at once, the page maybe still reading the article: the message waits for it, and is on it)
  await onPhone.ask(script({ name: "set_article_title", input: { title: "手機改的標題" } }));
  equal(await onPhone.steps(), ["✓ 提議改標題"], "proposed a title");
  await visible(onPhone.proposal.getByText("提議了 1 處修改，還沒有改"));
  equal((await stored(id)).title, "筆記", "not before 套用");
  const tapBox = (await onPhone.apply.boundingBox())!;
  equal(tapBox.height >= 40, true, `套用 is big enough to tap (${tapBox.height})`);
  await onPhone.apply.click();
  await visible(onPhone.dialog.getByText("已套用 1 處修改"));
  await eventually(async () => (await stored(id)).title, "手機改的標題", "the title changed");
  const sheetBox = (await onPhone.dialog.boundingBox())!;
  const view = phone.viewportSize()!;
  equal(Math.round(sheetBox.y + sheetBox.height) >= view.height - 2 && sheetBox.width >= view.width - 2, true, "a sheet at the bottom");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/agent-article-phone.png` });
  await phone.context().close();

  // B18–19. a picture: drawn with 生圖's model and OpenAI's key (Claude's key to Claude alone), put in the article
  const pics = await make("圖片", "開頭一段。");
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY, openai: FAKE_OPENAI_KEY });
  const outside: string[] = [];
  page.on("request", (r) => { if (!r.url().startsWith(h.baseUrl) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) outside.push(r.url()); });
  await page.goto(`${h.baseUrl}/read/${pics}`);
  await ai.openHere();
  const drawnBefore = h.openai.images.length;
  await ai.ask(script({ name: "generate_image", input: { prompt: "一隻紅色的貓" } }, { name: "insert_in_article", input: { text: "$1.markdown" } }));
  const cat = page.locator('.article-body img[alt="一隻紅色的貓"]:not(ins *)');
  // P11. the picture is drawn and kept, but it is in the article only once the proposal is applied
  equal((await ai.steps())[0], "✓ 畫了一張圖", "drawn");
  await visible(proposal.getByText("提議了 1 處修改，還沒有改"));
  equal([await cat.count(), (await stored(pics)).body], [0, "開頭一段。"], "no picture in the article before 套用");
  await apply.click();
  await ai.close();
  await visible(cat);
  equal(h.openai.images.length, drawnBefore + 1, "drawn once");
  equal(h.openai.images.at(-1).model, "gpt-image-2.6-flare", "the 生圖 model");
  const { dominant } = await sharp(Buffer.from(await (await h.api((await cat.getAttribute("src"))!)).arrayBuffer())).stats();
  equal(dominant.r > 150 && dominant.g < 100 && dominant.b < 100, true, "a red picture");
  // B22. an SVG with a script and things outside, with Chinese words: kept as a picture, nothing reaches outside
  await ai.ask(script({ name: "draw_svg", input: {
    title: "流程圖",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" onload="fetch(\'https://evil.example/x\')"><script>fetch("https://evil.example/y")</script><rect width="300" height="200" fill="#3366cc"/><image href="https://evil.example/z.png"/><text x="20" y="100" font-size="40" fill="#fff">流程圖</text></svg>',
  } }, { name: "insert_in_article", input: { text: "$1.markdown" } }));
  const chart = page.locator('.article-body img[alt="流程圖"]:not(ins *)');
  await apply.click();
  await ai.close();
  await visible(chart);
  await eventually(async () => chart.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), true, "the SVG drawn as a picture");
  equal((await stored(pics)).body.includes("<svg"), false, "no SVG in the article");
  // B23. an attached picture: only the one asked for is kept
  const blue = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#2a4fd0" } }).png().toBuffer();
  const green = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#2ad04f" } }).png().toBuffer();
  // what goes along sits above the words, each with its own ×
  await ai.open();
  await dialog.getByLabel("選擇要附的檔案").setInputFiles([{ name: "紅.png", mimeType: "image/png", buffer: blue }]);
  await dialog.getByRole("list", { name: "附件" }).getByRole("button", { name: "移除 紅.png" }).click();
  await gone(dialog.getByRole("list", { name: "附件" }));
  await dialog.getByLabel("選擇要附的檔案").setInputFiles([{ name: "藍.png", mimeType: "image/png", buffer: blue }, { name: "綠.png", mimeType: "image/png", buffer: green }]);
  await visible(dialog.getByRole("list", { name: "附件" }).getByText("綠.png"));
  const filesBefore = (await stored(pics)).body.match(/\/api\/files\//g)!.length;
  await ai.ask(script({ name: "save_attachment", input: { index: 2 } }, { name: "insert_in_article", input: { text: "$1.markdown" } }));
  await apply.click();
  await ai.close();
  await visible(page.locator('.article-body img[alt="綠"]:not(ins *)'));
  equal((await stored(pics)).body.match(/\/api\/files\//g)!.length, filesBefore + 1, "one more picture");
  // (that the pictures stay with the thread and go again with the next message: ask, the same AgentJobService)
  equal(outside, [], "nothing reached outside");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-article-pictures.png` });

  // B24. only a Cloudflare key for pictures (2026-11-30): FLUX.1 Schnell draws it with the account's id and the token,
  // nothing goes to OpenAI, and it is in the article
  const cf = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, cf, { claude: FAKE_CLAUDE_KEY, cloudflare: FAKE_CLOUDFLARE_KEY });
  const cfAi = aiDialog(cf);
  // the conversation is read again each time the dialog opens: wait for the messages already on it
  // each opening after a reload is a new conversation
  const cfSay = (words: string, _before: number) => cfAi.ask(words);
  const flux = await make("Cloudflare 的圖", "開頭一段。");
  await cf.goto(`${h.baseUrl}/read/${flux}`);
  await cfAi.openHere();
  const openaiBefore = h.openai.images.length;
  const runsBefore = h.cloudflare.runs.length;
  await cfSay(script({ name: "generate_image", input: { prompt: "一隻紅色的狐狸" } }, { name: "insert_in_article", input: { text: "$1.markdown" } }), 0);
  await cfAi.apply.click();
  await cfAi.close();
  await visible(cf.locator('.article-body img[alt="一隻紅色的狐狸"]'));
  equal(h.cloudflare.runs.length, runsBefore + 1, "Cloudflare drew it once");
  const run = h.cloudflare.runs.at(-1)!;
  equal([run.account, run.model], [FAKE_CLOUDFLARE_ACCOUNT, "@cf/black-forest-labs/flux-1-schnell"], "FLUX.1 Schnell on the account given");
  equal(h.openai.images.length, openaiBefore, "nothing went to OpenAI");
  if (SHOTS) await cf.screenshot({ path: `${SHOTS}/agent-article-cloudflare.png` });

  // B25. the day's free Neurons used up (429), then a token that may not run models (403): the AI says why, and no token
  let sent = 1;
  for (const [key, token, why] of [
    [FAKE_CLOUDFLARE_SPENT_KEY, FAKE_CLOUDFLARE_SPENT_TOKEN, "免費額度（Neurons）用完了"],
    [FAKE_CLOUDFLARE_NARROW_KEY, FAKE_CLOUDFLARE_NARROW_TOKEN, "檢查 Cloudflare 的 Account ID 與 API Token"],
  ] as const) {
    await keepAiKeys(h, cf, { cloudflare: key });
    await cf.goto(`${h.baseUrl}/read/${flux}`);
    await cfAi.openHere();
    const reply = await cfSay(script({ name: "generate_image", input: { prompt: "一片海" } }), sent++);
    equal((await cfAi.steps(reply))[0], "✗ 生圖失敗", "the picture failed");
    await visible(reply.getByText(why, { exact: false }));
    const words = (await reply.textContent()) ?? "";
    equal(words.includes(token) || words.includes(FAKE_CLOUDFLARE_TOKEN), false, "no token in the answer");
    const { threads } = await json(`/api/articles/${flux}/ai/threads`) as { threads: { id: string }[] };
    const kept = JSON.stringify(await Promise.all(threads.map((t) => json(`/api/articles/${flux}/ai/threads/${t.id}`))));
    equal(kept.includes(why) && !kept.includes(token), true, "the reason kept with the thread, the token not");
  }
  equal(/!\[一片海\]/.test((await stored(flux)).body), false, "no picture put in");
  await cf.context().close();


  // A8. an HTML article cannot be changed: a conversation there is 問 AI's own (a visitor never sees any: privacy)
  const html = await make("新聞", "<h1>新聞</h1><p>內容</p>", { format: "html" });
  await page.goto(`${h.baseUrl}/read/${html}`);
  await visible(page.getByRole("button", { name: "更多動作" }));
  await ai.open();
  await visible(dialog.getByRole("heading", { name: "問你讀過的東西" }));
  await ai.close();
}
