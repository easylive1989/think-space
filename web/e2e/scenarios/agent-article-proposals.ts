import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** AI's proposals on an article, from 問 AI's one dialog: split from agent-article so each stays under the 5 minutes. */
export async function run(h: Harness) {
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/`);
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await proposals(h, page);
  await review(h, page);
}
/**
 * What a proposal goes through besides 套用 and 拒絕 (docs/superpowers/specs/2026-12-02-ai-proposals-design.md): the agent
 * reads what it proposed, a later message goes on with the same proposal, it waits through a reload and in another
 * tab, nothing of it is found or mentioned before it is applied, 停止 keeps what was proposed, and one the article
 * outran is never applied (what AI wrote can be copied).
 */
async function proposals(h: Harness, page: Page) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const stored = async (id: string) => (await json(`/api/articles/${id}`)) as { title: string; body: string; version: number };
  const script = (...tools: unknown[]) => `幫我改 工具：${JSON.stringify(tools)}`;
  const edit = (old: string, now: string) => ({ name: "edit_article", input: { edits: [{ old, new: now }] } });
  const other = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "被提到的那篇", body: "x" }) })).id as string;
  const BODY = "甲段原本的字。\n\n中段不動。\n\n乙段原本的字。";
  const id = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "提議", body: BODY }) })).id as string;
  const ai = aiDialog(page);
  const { dialog, proposal, apply } = ai;
  const found = async (q: string) => ((await json(`/api/search?q=${encodeURIComponent(q)}`)).articles as { article: { id: string } }[]).map((a) => a.article.id);
  const mentionedBy = async () => JSON.stringify(await json(`/api/articles/${other}/relations`));
  await page.goto(`${h.baseUrl}/read/${id}`);

  // P5. in one message the agent reads the article with what it proposed a step before
  await ai.ask(`${script(edit("甲段原本的字。", `甲段提議的字，見 [[${other}|被提到的那篇]] 提議獨有詞ZQPW。`), { name: "read_article", input: {} })}\n回答：讀到：{{$2.body}}（{{$2.proposed}}）`);
  await visible(dialog.getByText("讀到：甲段提議的字", { exact: false }));
  await visible(dialog.getByText("（true）", { exact: false }));
  await visible(proposal.getByText("提議了 1 處修改，還沒有改"));
  equal((await stored(id)).body, BODY, "the article is as it was");

  // P9. what is only proposed is not found by search, and mentions nothing yet
  equal(await found("提議獨有詞ZQPW"), [], "a proposal is not searched");
  equal((await mentionedBy()).includes(id), false, "a proposal mentions nothing");

  // P6. a later message goes on with the proposal that waits: one proposal, on the newest message, with both changes
  await ai.ask(script(edit("乙段原本的字。", "乙段也提議改了。")));
  await visible(proposal.getByText("提議了 2 處修改，還沒有改"));
  equal([await proposal.count(), await apply.count()], [1, 1], "one proposal, one 套用");
  equal((await stored(id)).body, BODY, "still nothing written");

  // a proposal that waits is never out of sight: another conversation says so, and 看提議 goes back to it
  await dialog.getByRole("button", { name: "＋ 新問題" }).click();
  equal(await proposal.count(), 0, "a new conversation has no proposal of its own");
  // (to its end: 看提議 pressed while it is still being sent goes back to it as the sending finishes)
  await ai.ask("只回答 另一串");
  const elsewhere = dialog.getByRole("status").filter({ hasText: "另一串對話有 2 處還沒套用的提議。" });
  await elsewhere.getByRole("button", { name: "看提議" }).click();
  await visible(proposal.getByText("提議了 2 處修改，還沒有改"));
  await gone(elsewhere);

  // P8. it waits through a reload (said over the article, the dialog closed) and is there in another tab
  await page.reload();
  const bar = page.getByRole("status").filter({ hasText: "AI 提議了 2 處修改，還沒有改這篇" });
  await visible(bar);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/agent-article-waits.png` });
  await bar.getByRole("button", { name: "對話紀錄" }).click();
  await visible(proposal.getByText("提議了 2 處修改，還沒有改"));
  const tab = await page.context().newPage();
  await tab.goto(`${h.baseUrl}/read/${id}`);
  const tabBar = tab.getByRole("status").filter({ hasText: "AI 提議了 2 處修改，還沒有改這篇" });
  await tabBar.getByRole("button", { name: "對話紀錄" }).click();
  const tabAi = aiDialog(tab);
  await visible(tabAi.proposal.getByText("提議了 2 處修改，還沒有改"));
  // applied in the other tab: one write with both changes; found and mentioned from then on
  await tabAi.apply.click();
  await visible(tabAi.dialog.getByText("已套用 2 處修改"));
  await tabAi.close();
  await visible(tab.locator(".article-body").getByText("乙段也提議改了。"));
  await visible(tab.locator(".article-body").getByText("甲段提議的字", { exact: false }));
  equal([(await stored(id)).version, (await stored(id)).body], [2, `甲段提議的字，見 [[${other}|被提到的那篇]] 提議獨有詞ZQPW。\n\n中段不動。\n\n乙段也提議改了。`], "applied as one write");
  await eventually(() => found("提議獨有詞ZQPW"), [id], "found once applied");
  equal((await mentionedBy()).includes(id), true, "mentioned once applied");
  await tab.close();
  // this tab's 套用 is late: the proposal was decided already, and it says so without writing again
  await apply.click();
  await visible(dialog.getByText("已套用 2 處修改"));
  equal((await stored(id)).version, 2, "not written twice");

  // P10. 停止 after the first step: what was proposed so far stays, to apply or reject
  await ai.say(`等一下 ${script(edit("中段不動。", "中段在停止前提議了。"), edit("乙段也提議改了。", "這一步來不及。"))}`);
  await eventually(async () => (await ai.steps()).includes("✓ 提議改文章 1 處"), true, "the first step done");
  await dialog.getByRole("button", { name: "停止", exact: true }).first().click();
  await visible(dialog.getByText("已停止，已經提議的留著。"));
  await visible(proposal.getByText("提議了 1 處修改，還沒有改"));
  equal((await stored(id)).version, 2, "stopped: nothing written");

  // P7. the owner changes the article (elsewhere) before deciding: 套用 writes nothing, and what AI wrote can be copied
  const now = await stored(id);
  equal((await h.api(`/api/articles/${id}`, { method: "PATCH", body: JSON.stringify({ base: now.version, body: `${now.body}\n\n我自己加的一段。` }) })).status, 200, "the owner's edit");
  await apply.click();
  await visible(proposal.getByText("這裡之後被改過了，這份提議沒有套用。"));
  equal(await apply.count(), 0, "it cannot be applied any more");
  equal([(await stored(id)).version, (await stored(id)).body.endsWith("我自己加的一段。"), (await stored(id)).body.includes("中段在停止前提議了。")], [3, true, false], "the owner's edit is kept, the proposal not written");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.baseUrl });
  await dialog.getByRole("button", { name: "複製 AI 寫的內容" }).click();
  await visible(dialog.getByRole("button", { name: "已複製" }));
  equal((await page.evaluate(() => navigator.clipboard.readText())).includes("中段在停止前提議了。"), true, "what AI wrote is on the clipboard");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-article-outdated.png` });
  // the next message proposes on the article as it is now
  await ai.ask(script(edit("我自己加的一段。", "我自己加的一段，AI 再提議。")));
  await visible(proposal.filter({ hasText: "提議了 1 處修改，還沒有改" }));
  await apply.click();
  await ai.close();
  await visible(page.locator(".article-body").getByText("我自己加的一段，AI 再提議。"));
}

/**
 * A proposal drawn in the article itself (Task 2 of docs/superpowers/specs/2026-12-02-ai-proposals-design.md): what
 * would go is in <del>, what would come in <ins>; the owner says yes or no to each place, and the article is written
 * once, with only the places taken, when the last one is decided. A message of the dialog's that ends with a proposal
 * closes the dialog, and the article shows it.
 */
async function review(h: Harness, page: Page) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const stored = async (id: string) => (await json(`/api/articles/${id}`)) as { title: string; body: string; version: number };
  const script = (...tools: unknown[]) => `幫我改 工具：${JSON.stringify(tools)}`;
  const edit = (old: string, now: string) => ({ name: "edit_article", input: { edits: [{ old, new: now }] } });
  const BODY = "樣本平均數的分佈會變成常態分佈。\n\n中段不動。\n\n要刪的一段。\n\n結尾。";
  const id = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "差異", body: BODY }) })).id as string;
  const four = script({ name: "set_article_title", input: { title: "差異（新）" } }, edit("會變成常態分佈", "會趨近常態分佈"),
    edit("要刪的一段。\n\n", ""), edit("結尾。", "結尾。\n\n新加的一段。"));
  const ai = aiDialog(page);
  const { dialog } = ai;
  const diff = page.locator(".proposal-review");
  const bar = diff.getByRole("group", { name: "AI 的提議" });
  const place = (n: number, kind: string) => diff.getByRole("region", { name: `第 ${n} 處：${kind}` });
  const strip = page.getByRole("status").filter({ hasText: "還沒有改這篇" });
  await page.goto(`${h.baseUrl}/read/${id}`);

  // D1, E10. the message ends with a proposal: the dialog makes way and the article turns into the difference
  await ai.say(four);
  await ai.closed();
  await visible(bar.getByText("AI 提議了 4 處修改"));
  await visible(bar.getByText("文章還沒有被改動"));
  await visible(place(1, "修改").locator("del.proposal-old").getByRole("heading", { name: "差異", exact: true }));
  await visible(place(1, "修改").locator("ins.proposal-new").getByRole("heading", { name: "差異（新）" }));
  await visible(place(2, "修改").locator("del.proposal-old").getByText("樣本平均數的分佈會變成常態分佈。"));
  await visible(place(2, "修改").locator("ins.proposal-new").getByText("樣本平均數的分佈會趨近常態分佈。"));
  await visible(place(3, "刪除").locator("del.proposal-old").getByText("要刪的一段。"));
  equal(await place(3, "刪除").locator("ins").count(), 0, "a removed block has nothing new");
  await visible(place(4, "新增").locator("ins.proposal-new").getByText("新加的一段。"));
  equal(await place(4, "新增").locator("del").count(), 0, "an added block has nothing old");
  await visible(diff.locator(".article-body").getByText("中段不動。"));
  equal(await diff.locator(":is(del, ins)").getByText("中段不動。").count(), 0, "what stays is not marked");
  // the words that changed inside a changed block are drawn stronger
  equal(await page.evaluate(() => [...(CSS.highlights.get("think-diff-del") ?? [])].map(String).concat([...(CSS.highlights.get("think-diff-ins") ?? [])].map(String))),
    ["變成", "（新）", "趨近"], "the changed words");
  equal(await stored(id), { ...(await stored(id)), title: "差異", body: BODY, version: 1 }, "nothing written");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-article-diff.png` });

  // D8. 下一處 and 上一處 go from place to place (the place takes the focus)
  const at = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.place ?? "");
  await bar.getByRole("button", { name: "下一處" }).click();
  equal(await at(), "title", "the first place");
  await bar.getByRole("button", { name: "下一處" }).focus();
  await page.keyboard.press("Enter");
  equal(await at(), "h0", "the next one, by the keyboard");
  await bar.getByRole("button", { name: "上一處" }).click();
  equal(await at(), "title", "and back");

  // D2, D3, D6. place by place: nothing is written until the last one is decided; one can be taken back meanwhile
  await diff.getByRole("button", { name: "接受第 2 處" }).click();
  await diff.getByRole("button", { name: "拒絕第 3 處" }).click();
  await visible(bar.getByText("還有 2 處沒決定"));
  await visible(place(2, "修改").getByText("已接受"));
  await visible(place(3, "刪除").getByText("已拒絕"));
  equal(await place(2, "修改").locator("del").count(), 0, "a place taken shows what it will be");
  await visible(place(3, "刪除").getByText("要刪的一段。"));
  await place(3, "刪除").getByRole("button", { name: "改回未決定" }).click();
  await visible(bar.getByText("還有 3 處沒決定"));
  await visible(place(3, "刪除").locator("del.proposal-old"));
  await diff.getByRole("button", { name: "拒絕第 3 處" }).click();
  await diff.getByRole("button", { name: "拒絕第 1 處" }).click();
  equal((await stored(id)).version, 1, "nothing written while a place is open");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-article-diff-deciding.png` });
  await bar.getByRole("button", { name: "套用其餘 1 處" }).click();
  await gone(diff);
  equal(await stored(id), { ...(await stored(id)), title: "差異", version: 2, body: "樣本平均數的分佈會趨近常態分佈。\n\n中段不動。\n\n要刪的一段。\n\n結尾。\n\n新加的一段。" },
    "only the places taken are written, in one write");
  await visible(page.locator(".article-read .article-body").getByText("新加的一段。"));
  await visible(page.getByRole("heading", { level: 1, name: "差異", exact: true }));
  await ai.open();
  await visible(dialog.getByText("已套用 2 處修改，拒絕 2 處"));
  await dialog.getByRole("button", { name: "復原這次" }).click();
  await eventually(async () => (await stored(id)).body, BODY, "復原這次 puts the whole article back");

  // D4. 全部拒絕: nothing written, the article as it was
  await ai.say(four);
  await ai.closed();
  await visible(bar.getByText("AI 提議了 4 處修改"));
  const before = (await stored(id)).version;
  await bar.getByRole("button", { name: "全部拒絕" }).click();
  await gone(diff);
  equal([(await stored(id)).version, (await stored(id)).body], [before, BODY], "nothing written");
  await visible(page.locator(".article-read .article-body").getByText("要刪的一段。"));
  await ai.open();
  await visible(dialog.getByText("已拒絕，沒有改").last());

  // D5. 稍後再看 goes back to the article; 看差異 (over the article, and on the dialog's card) opens it again, after a reload too
  await ai.say(four);
  await ai.closed();
  await visible(bar.getByText("AI 提議了 4 處修改"));
  await bar.getByRole("button", { name: "稍後再看" }).click();
  await gone(diff);
  await visible(page.locator(".article-read .article-body").getByText("樣本平均數的分佈會變成常態分佈。"));
  await ai.open();
  await ai.proposal.getByRole("button", { name: "看差異" }).click();
  await ai.closed();
  await visible(bar.getByText("AI 提議了 4 處修改"));
  await page.reload();
  await visible(strip);
  equal(await diff.count(), 0, "not opened by itself after a reload");
  await strip.getByRole("button", { name: "看差異" }).click();
  await visible(place(4, "新增").locator("ins.proposal-new").getByText("新加的一段。"));

  // D7. the article is changed elsewhere while it is looked at: nothing of the proposal is written, and it says so
  const now = await stored(id);
  equal((await h.api(`/api/articles/${id}`, { method: "PATCH", body: JSON.stringify({ base: now.version, body: `${now.body}\n\n我自己加的一段。` }) })).status, 200, "the owner's edit");
  await diff.getByRole("button", { name: "接受第 4 處" }).click();
  await bar.getByRole("button", { name: "拒絕其餘 3 處" }).click();
  await visible(page.getByRole("alert").filter({ hasText: "這篇之後被改過了，這份提議沒有套用。" }));
  await gone(diff);
  equal([(await stored(id)).version, (await stored(id)).body], [now.version + 1, `${now.body}\n\n我自己加的一段。`], "the owner's edit is kept, the proposal not written");

  // D9. while the article is edited, a proposal saves what was typed, leaves the editor and shows the difference
  await page.goto(`${h.baseUrl}/read/${id}`);
  await page.locator(".article-top").getByRole("button", { name: "編輯", exact: true }).click();
  const editor = page.locator(".article-body-editing .ProseMirror");
  await visible(editor);
  await editor.getByText("中段不動。").click();
  await page.keyboard.press("End");
  await page.keyboard.type("我打的字。");
  await ai.open();
  await ai.say(script(edit("中段不動。", "中段在編輯時提議。")));
  await ai.closed();
  await visible(place(1, "修改").locator("ins.proposal-new").getByText("中段在編輯時提議。"));
  equal(await page.locator(".article-body-editing").count(), 0, "the editor is left");
  equal((await stored(id)).body.includes("我打的字。"), true, "what was typed is saved");
  await bar.getByRole("button", { name: "全部套用" }).click();
  await gone(diff);
  await visible(page.locator(".article-read .article-body").getByText("中段在編輯時提議。"));
  equal((await stored(id)).body.includes("中段在編輯時提議。"), true, "全部套用 writes it");

  // D8, E10. on a phone the dialog makes way too, the difference is in the article, and 接受, 拒絕 are big enough to tap
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  await phone.goto(`${h.baseUrl}/read/${id}`);
  const onPhone = aiDialog(phone);
  await onPhone.openHere();
  await onPhone.say(script(edit("結尾。", "結尾在手機上提議。")));
  await onPhone.closed();
  const tap = phone.locator(".proposal-review").getByRole("button", { name: "接受第 1 處" });
  await visible(tap);
  const size = (await tap.boundingBox())!;
  equal(size.height >= 40, true, `接受 is ${size.height}px high`);
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "the page does not scroll sideways");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/agent-article-diff-phone.png` });
  await tap.tap();
  await eventually(async () => (await stored(id)).body.includes("結尾在手機上提議。"), true, "the last place decided writes it");
  await phone.context().close();
}

/** puts the editor's cursor right after `text` */
