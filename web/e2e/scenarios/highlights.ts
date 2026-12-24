import type { ArticleRecord, ElementRecord } from "@think/shared";
import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { createSpace, getElements, putElements, shapeElement } from "../fixtures";
import type { Harness } from "../harness";
import { highlightsOf, nextConfirm, painted, paintedAt, selectWords } from "../highlight-helpers";

const SHOTS = process.env.E2E_SHOTS;

const BODY = "系統一很快，**幾乎不費力**，也容易出錯。\n\n系統二很慢。系統一很快，但系統二會檢查。\n\n認知偏誤無所不在，連專家也一樣。";
const colorOf = (e: ElementRecord | undefined) => (e?.data as { customData?: { color?: string } } | undefined)?.customData?.color ?? "yellow";
const quotes = async (h: Harness, spaceId: string) => (await getElements(h, spaceId)).filter((e) => e.kind === "quote");
async function openCanvas(page: Page, h: Harness, spaceId: string) {
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  await page.locator(".excalidraw").waitFor();
}
const quoteCard = (page: Page, text: string) => page.locator(".card.quote", { hasText: text });

export async function run(h: Harness) {
  const club = await createSpace(h, "讀書會");
  const work = await createSpace(h, "工作");
  const res = await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "雙系統理論", body: BODY }) });
  const article = (await res.json()) as ArticleRecord;
  const owner = await h.newPage({ loggedIn: true });
  const side = owner.locator(".reader-side");

  // 1. in an article, words selected where they are twice: a colour highlights them, where they were selected
  await owner.goto(`${h.baseUrl}/read/${article.id}`);
  const body = owner.locator(".article-read .article-body");
  await visible(body.getByText("認知偏誤無所不在"));
  await selectWords(body, "系統一很快", 1);
  const menu = owner.getByRole("toolbar", { name: "畫線" });
  await menu.getByRole("button", { name: "黃" }).click();
  await gone(menu);
  await eventually(() => painted(owner, "yellow"), "系統一很快", "drawn in yellow");
  equal(await owner.evaluate(() => {
    const range = [...CSS.highlights.get("think-hl-yellow")!][0] as Range;
    return range.startContainer.parentElement!.closest("p")!.textContent!.startsWith("系統二很慢");
  }), true, "drawn where it was selected, not where the words are first");
  await eventually(async () => (await highlightsOf(h, article.id)).length, 1, "saved");
  const made = (await highlightsOf(h, article.id))[0]!.highlight;
  equal({ quote: made.quote, doc: made.doc, locator: made.locator?.kind }, { quote: "系統一很快", doc: { kind: "article", id: article.id }, locator: "article" }, "the highlight");

  // 2. tapped: another colour; then 送到 space, to two spaces, a card in each
  const tap = async (color: "yellow" | "green" | "blue") => {
    const at = await paintedAt(owner, color);
    await owner.mouse.click(at.x, at.y);
  };
  const tapped = owner.getByRole("toolbar", { name: "這段畫線" });
  await tap("yellow");
  await tapped.getByRole("button", { name: "綠" }).click();
  await eventually(() => painted(owner, "green"), "系統一很快", "drawn in green");
  const dialog = owner.getByRole("dialog", { name: "送到" });
  for (const name of ["讀書會", "工作"]) {
    await tap("green");
    await tapped.getByRole("button", { name: "送到…" }).click();
    await dialog.getByRole("combobox", { name: "白板" }).selectOption({ label: name });
    await dialog.getByRole("button", { name: "送出" }).click();
    await visible(dialog.getByRole("status").filter({ hasText: `已送到「${name}」` }));
    await dialog.getByRole("button", { name: "完成" }).click();
    await gone(dialog);
  }
  for (const s of [club, work]) {
    const [c] = await quotes(h, s);
    equal({ cardId: c?.cardId, text: c?.text, color: colorOf(c) }, { cardId: made.id, text: `系統一很快\n\n— [[${made.id}|雙系統理論]]`, color: "green" }, "its card");
  }
  await owner.getByRole("tab", { name: "畫線 1" }).click();
  await visible(side.locator(".hl-side-row", { hasText: "系統一很快" }).getByText(/讀書會、工作|工作、讀書會/));
  // the article's 被提到 lists its cards
  await owner.getByRole("tab", { name: "被提到" }).click();
  await visible(side.getByText("讀書會"));
  await visible(side.getByText("工作"));

  // 3. its colour changed in the article changes every card of it
  await tap("green");
  await tapped.getByRole("button", { name: "藍" }).click();
  await eventually(async () => [colorOf((await quotes(h, club))[0]), colorOf((await quotes(h, work))[0])], ["blue", "blue"], "its cards' colour");
  // the article draws it in blue once the server has said so; tapped before that, the tap would find nothing blue
  await eventually(() => painted(owner, "blue"), "系統一很快", "drawn in blue");

  // 4. deleted in the article, after saying which spaces have it: its cards go too
  await tap("blue");
  const asked = nextConfirm(owner);
  await tapped.getByRole("button", { name: "刪除" }).click();
  if (!/^這段畫線在 2 個白板裡（(讀書會、工作|工作、讀書會)），刪除後那些卡也會一起刪掉。$/.test(await asked)) throw new Error(`deleting asks: ${await asked}`);
  await eventually(() => painted(owner, "blue"), "", "no longer drawn");
  await eventually(async () => [(await quotes(h, club)).length, (await quotes(h, work)).length], [0, 0], "its cards are gone");
  equal((await highlightsOf(h, article.id)).length, 0, "no highlight left");

  // 5. selected words sent to a space are made a highlight as they go, its card right of what is there (a native
  // rectangle: not a sticky note, which #9 looks for); when an edit takes its words away, the highlight stays, its
  // card too, and the article says the words changed
  const there = shapeElement("rectangle", 400, 0, 300, 200);
  await putElements(h, club, [there]);
  await selectWords(body, "認知偏誤無所不在");
  if (SHOTS) {
    await visible(menu);
    await owner.screenshot({ path: `${SHOTS}/highlight-menu.png` });
  }
  await menu.getByRole("button", { name: "送到…" }).click();
  await dialog.getByRole("combobox", { name: "白板" }).selectOption({ label: "讀書會" });
  await dialog.getByRole("button", { name: "送出" }).click();
  await visible(dialog.getByRole("status").filter({ hasText: "已送到「讀書會」" }));
  await dialog.getByRole("button", { name: "完成" }).click();
  await eventually(() => painted(owner, "yellow"), "認知偏誤無所不在", "drawn in yellow, the colour picked by default");
  const now = (await (await h.api(`/api/articles/${article.id}`)).json()) as ArticleRecord;
  const edited = await h.api(`/api/articles/${article.id}`, {
    method: "PATCH", body: JSON.stringify({ base: now.version, body: BODY.replace("認知偏誤無所不在", "偏誤到處都是") }),
  });
  equal(edited.status, 200, "the article edited");
  await owner.reload();
  await visible(body.getByText("偏誤到處都是"));
  await owner.getByRole("tab", { name: "畫線 1" }).click();
  await visible(side.locator(".hl-side-row", { hasText: "認知偏誤無所不在" }).getByText("原文已改"));
  equal(await painted(owner, "yellow"), "", "nothing drawn for words no longer there");
  equal((await quotes(h, club)).map((e) => e.text.split("\n")[0]), ["認知偏誤無所不在"], "its card stays");
  const sent = (await quotes(h, club))[0]!.data as { x: number };
  if (!(sent.x >= 400 + 300)) throw new Error(`the card is not right of what is there (x ${sent.x})`);

  // 6. in a space, a highlight typed in by hand (from a paper book), put in where the screen is
  await openCanvas(owner, h, work);
  await owner.locator(".card-bar").getByRole("button", { name: "畫線", exact: true }).click();
  const hl = owner.getByRole("dialog", { name: "畫線" });
  await hl.getByRole("tab", { name: "新增" }).click();
  await hl.getByRole("textbox", { name: "引文" }).fill("習慣是自我提升的複利");
  await hl.getByRole("radio", { name: "自己輸入" }).check();
  await hl.getByRole("textbox", { name: "出處" }).fill("原子習慣 p.32");
  await hl.getByRole("radiogroup", { name: "畫線顏色" }).getByRole("radio", { name: "粉紅" }).click();
  await hl.getByRole("button", { name: "建立並放進來" }).click();
  await gone(hl);
  await visible(quoteCard(owner, "習慣是自我提升的複利"));
  await eventually(async () => (await quotes(h, work)).length, 1, "its card saved");
  const typed = (await quotes(h, work))[0]!;
  equal({ text: typed.text, color: colorOf(typed), hasCard: !!typed.cardId }, { text: "習慣是自我提升的複利\n\n— 原子習慣 p.32", color: "pink", hasCard: true }, "the typed highlight's card");

  // 7. found from another space's 畫線 and put in there: one highlight, a card in each space
  await openCanvas(owner, h, club);
  await owner.locator(".card-bar").getByRole("button", { name: "畫線", exact: true }).click();
  await visible(hl.locator(".hl-item", { hasText: "認知偏誤無所不在" }).getByText("已在此白板"));
  await hl.getByRole("searchbox", { name: "搜尋畫線" }).fill("複利");
  await gone(hl.locator(".hl-item", { hasText: "認知偏誤無所不在" }));
  // a highlight is changed and deleted on the card wall, not here (2026-11-24): no ⋯, a way there instead
  const listed = hl.locator(".hl-item", { hasText: "習慣是自我提升的複利" });
  equal(await listed.getByRole("button", { name: "更多" }).count(), 0, "no ⋯ on a listed highlight");
  await visible(hl.getByRole("link", { name: "卡片" }));
  await listed.getByRole("button", { name: "放進來" }).click();
  await gone(hl);
  await visible(quoteCard(owner, "習慣是自我提升的複利"));
  await eventually(async () => (await quotes(h, club)).some((e) => e.cardId === typed.cardId), true, "put in the second space");

  // 8. its card here has no colours or 編輯畫線 (its colour is changed on the card wall: cards, and every card of it
  // follows: #3)
  const box = (await quoteCard(owner, "習慣是自我提升的複利").boundingBox())!;
  await owner.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  // (its settings, had it any, show as soon as it is selected)
  await owner.waitForTimeout(500);
  equal(await owner.getByRole("button", { name: "畫線顏色 綠" }).count(), 0, "no colours on a highlight's card");
  equal(await owner.getByRole("button", { name: "編輯畫線" }).count(), 0, "no 編輯畫線 on a highlight's card");

  // 9. a copy made on the canvas is a sticky note saying the same, not another card of the highlight (selected anew:
  // a second click on a selected card would make it the active one)
  await owner.mouse.click(1200, 760);
  await owner.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await owner.keyboard.press("ControlOrMeta+d");
  await eventually(async () => {
    const sticky = (await getElements(h, club)).find((e) => e.kind === "sticky");
    return sticky ? { text: sticky.text, cardId: sticky.cardId ?? null } : null;
  }, { text: "習慣是自我提升的複利\n\n— 原子習慣 p.32", cardId: null }, "the copy saved as a sticky note");
  equal((await quotes(h, club)).length, 2, "the highlights' cards in the space");

  // 10. search finds it, in 畫線, with the spaces it is in; from a third space's search it is put in there
  await owner.goto(`${h.baseUrl}/search?q=${encodeURIComponent("複利")}`);
  const found = owner.locator("section", { has: owner.getByRole("heading", { name: "畫線" }) }).locator(".hit", { hasText: "原子習慣" });
  await visible(found);
  await visible(found.getByText(/讀書會、工作|工作、讀書會/));
  const third = await createSpace(h, "第三個");
  await openCanvas(owner, h, third);
  await owner.locator(".canvas-page").getByRole("button", { name: "搜尋", exact: true }).click();
  await owner.getByRole("searchbox", { name: "搜尋", exact: true }).fill("複利");
  const search = owner.getByRole("dialog", { name: "搜尋" });
  // (the sticky note copy is found too, among 卡片)
  await search.locator("section", { has: owner.getByRole("heading", { name: "畫線" }) }).locator(".hit", { hasText: "原子習慣" })
    .getByRole("button", { name: "加到這個白板" }).click();
  await gone(search);
  await visible(quoteCard(owner, "習慣是自我提升的複利"));
  await eventually(async () => (await quotes(h, third)).map((e) => e.cardId), [typed.cardId], "put in from search");

  // 11. a card of a long highlight is not typed into: a double click opens it to be read, scrolled through
  const long = `長的引文開頭。${"一段很長的畫線，".repeat(60)}長的引文結尾。`;
  const created = await h.api("/api/highlights", { method: "POST", body: JSON.stringify({ quote: long, source: "長的書" }) });
  const longId = ((await created.json()) as { highlight: { id: string } }).highlight.id;
  equal((await h.api(`/api/spaces/${third}/highlights`, { method: "POST", body: JSON.stringify({ highlightId: longId, center: { x: 900, y: 300 } }) })).status, 200, "put in");
  await openCanvas(owner, h, third);
  const longCard = quoteCard(owner, "長的引文開頭");
  await visible(longCard);
  const at = (await longCard.boundingBox())!;
  await owner.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2);
  await owner.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await owner.mouse.wheel(0, 400);
  await eventually(async () => (await longCard.evaluate((el) => el.scrollTop)) > 0, true, "scrolled through");
  equal(await owner.locator(".card-editor").count(), 0, "not typed into");
}
