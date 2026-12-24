import type { ArticleRecord } from "@think/shared";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";
import { dragOver, highlightsOf, painted, paintedAt, selectWords } from "../highlight-helpers";

const SHOTS = process.env.E2E_SHOTS;
const BODY = "系統一很快，幾乎不費力。\n\n系統二很慢，需要專注。\n\n認知偏誤無所不在，連專家也一樣。";
const article = async (h: Harness, input: Record<string, string>) =>
  (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify(input) })).json()) as ArticleRecord;
const bodyOf = async (h: Harness, id: string) => ((await (await h.api(`/api/articles/${id}`)).json()) as ArticleRecord).body;
const quoted = (words: string, id: string, label: string) => `> ${words}\n>\n> — [[${id}|${label}]]`;

/**
 * 送到文章 (2026-12-15): words of an article sent through 送到… to the end of another one, as a blockquote whose source
 * opens the highlight; the dialog remembers 文章 and the article; a drawn highlight goes as it is; a new note of a quote;
 * what the article got meanwhile stays; 放進文章 with an article read in the panel beside it.
 */
export async function run(h: Harness) {
  const source = await article(h, { title: "雙系統理論", body: BODY });
  const note = await article(h, { title: "讀書筆記", body: "我的想法。" });
  await article(h, { title: "週記", body: "這週。" });
  await article(h, { title: "存下來的網頁", body: "<p>網頁</p>", format: "html" });
  const owner = await h.newPage({ loggedIn: true });
  const menu = owner.getByRole("toolbar", { name: "畫線" });
  const tapped = owner.getByRole("toolbar", { name: "這段畫線" });
  const dialog = owner.getByRole("dialog", { name: "送到" });
  const body = owner.locator(".article-read .article-body").first();

  // 1. selected words: 送到… asks where; 文章 lists the markdown articles, the newest first, then a new note; one found
  // by its words gets the quote at its end, and the words are drawn as a highlight
  await owner.goto(`${h.baseUrl}/read/${source.id}`);
  await visible(body.getByText("系統二很慢"));
  await selectWords(body, "系統一很快");
  await menu.getByRole("button", { name: "送到…" }).click();
  await visible(dialog);
  equal(await dialog.getByRole("tab", { name: "白板" }).getAttribute("aria-selected"), "true", "白板 first, the first time");
  await dialog.getByRole("tab", { name: "文章" }).click();
  await visible(dialog.getByRole("option", { name: "讀書筆記" }));
  equal(await dialog.getByRole("option").allTextContents(), ["週記", "讀書筆記", "雙系統理論", "新筆記，放這段引文"], "the articles that take words");
  await dialog.getByRole("combobox", { name: "文章" }).fill("讀書");
  equal(await dialog.getByRole("option").allTextContents(), ["讀書筆記", "新筆記，放這段引文"], "found by its words");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/send-to-article-dialog.png` });
  await dialog.getByRole("button", { name: "送出" }).click();
  await visible(dialog.getByRole("status").filter({ hasText: "已加到「讀書筆記」的最後" }));
  const [made] = await highlightsOf(h, source.id);
  equal(await bodyOf(h, note.id), `我的想法。\n\n${quoted("系統一很快", made!.highlight.id, "雙系統理論")}\n`, "the quote at the note's end");
  await dialog.getByRole("button", { name: "完成" }).click();
  await gone(dialog);
  await eventually(() => painted(owner, "yellow"), "系統一很快", "drawn as a highlight");

  // 2. changed elsewhere meanwhile (another tab): a drawn highlight goes as it is, with no colour to choose, into the
  // article remembered, and what the article got stays
  const now = (await (await h.api(`/api/articles/${note.id}`)).json()) as ArticleRecord;
  equal((await h.api(`/api/articles/${note.id}`, {
    method: "PATCH", body: JSON.stringify({ base: now.version, body: `${now.body}\n另一個分頁寫的。\n` }),
  })).status, 200, "edited in another tab");
  const at = await paintedAt(owner, "yellow");
  await owner.mouse.click(at.x, at.y);
  await tapped.getByRole("button", { name: "送到…" }).click();
  equal(await dialog.getByRole("tab", { name: "文章" }).getAttribute("aria-selected"), "true", "文章 remembered");
  await visible(dialog.getByRole("option", { name: "讀書筆記" }));
  equal(await dialog.getByRole("option").first().getAttribute("aria-selected"), "true", "the article sent to last, chosen");
  equal(await dialog.getByRole("option").first().textContent(), "讀書筆記", "the article sent to last, first");
  equal(await dialog.getByRole("radiogroup").count(), 0, "no colour for a drawn highlight");
  await dialog.getByRole("button", { name: "送出" }).click();
  await visible(dialog.getByRole("status"));
  const twice = await bodyOf(h, note.id);
  equal(twice.includes("另一個分頁寫的。"), true, `what the other tab wrote stays: ${twice}`);
  equal(twice.endsWith(`另一個分頁寫的。\n\n${quoted("系統一很快", made!.highlight.id, "雙系統理論")}\n`), true, `the quote again at its end: ${twice}`);
  equal((await highlightsOf(h, source.id)).length, 1, "the same highlight");

  // 3. the note shows the quote; its source opens the words where they were drawn
  await dialog.getByRole("link", { name: "打開文章" }).click();
  await owner.waitForURL(`**/read/${note.id}`);
  const quote = owner.locator(".article-read .article-body blockquote").first();
  await visible(quote.getByText("系統一很快"));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/send-to-article-note.png` });
  await quote.getByText("雙系統理論").click();
  await owner.waitForURL(`**/read/${source.id}**`);
  await eventually(() => painted(owner, "focus"), "系統一很快", "the words flash where they were drawn");

  // 4. a new note of a quote, in the colour chosen; opened from the dialog
  await visible(body.getByText("認知偏誤無所不在"));
  await selectWords(body, "認知偏誤無所不在");
  await menu.getByRole("button", { name: "送到…" }).click();
  await dialog.getByRole("option", { name: "新筆記，放這段引文" }).click();
  await dialog.getByRole("radio", { name: "綠" }).click();
  await dialog.getByRole("button", { name: "送出" }).click();
  await visible(dialog.getByRole("status").filter({ hasText: "已加到「雙系統理論的筆記」的最後" }));
  await dialog.getByRole("link", { name: "打開文章" }).click();
  await visible(owner.getByRole("heading", { name: "雙系統理論的筆記", level: 1 }));
  await visible(owner.locator(".article-read .article-body blockquote").getByText("認知偏誤無所不在"));
  const green = (await highlightsOf(h, source.id)).find((i) => i.highlight.quote === "認知偏誤無所不在")!;
  equal(green.highlight.color, "green", "made in the colour chosen");

  // 5. an article read in the panel beside: 放進文章 puts the words at its end at once; not while it is edited there
  await owner.goto(`${h.baseUrl}/read/${source.id}`);
  await visible(body.getByText("系統二很慢"));
  const panel = owner.getByRole("complementary", { name: "旁邊的面板" });
  await owner.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await panel.getByRole("tab", { name: "文章" }).click();
  await panel.getByRole("button", { name: "讀書筆記（文章）" }).click();
  await visible(panel.getByRole("heading", { name: "讀書筆記", level: 1 }));
  await selectWords(body, "系統二很慢");
  await visible(menu.getByRole("button", { name: "放進文章" }));
  equal(await menu.getByRole("button").allTextContents(), ["", "", "", "", "放進文章", "送到…"], "the article beside it first");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/put-in-article-panel.png` });
  await menu.getByRole("button", { name: "放進文章" }).click();
  await visible(panel.locator("blockquote").getByText("系統二很慢"));
  equal(await dialog.count(), 0, "no dialog");
  const second = (await highlightsOf(h, source.id)).find((i) => i.highlight.quote === "系統二很慢")!;
  equal((await bodyOf(h, note.id)).endsWith(`${quoted("系統二很慢", second.highlight.id, "雙系統理論")}\n`), true, "saved at its end");
  await panel.getByRole("button", { name: "編輯" }).click();
  await visible(panel.locator(".tiptap"));
  // the editor takes the focus as it opens, and with it the selection: select once it has
  await eventually(() => panel.locator(".tiptap").evaluate((el) => el.contains(document.activeElement)), true, "the editor has the focus");
  // dragged over with the mouse, as the owner does: a selection made by script while the editor has the focus is taken
  // back by the editor
  await dragOver(owner, body, "需要專注");
  await visible(menu.getByRole("button", { name: "送到…" }));
  equal(await menu.getByRole("button", { name: "放進文章" }).count(), 0, "nothing put into an article being edited");
}
