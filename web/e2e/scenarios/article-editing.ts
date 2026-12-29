import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";
import { caretToEnd, nothingSelected, selectToLineStart } from "../keys";

const SHOTS = process.env.E2E_SHOTS;

/**
 * The article editor: a toolbar shows every format an article keeps (its 圖片／影片 button: scenario article-images), and what is typed
 * goes to the server only on 完成 or Ctrl/⌘ S. Until then it is a draft kept on this device, offered again when the
 * article is opened, and closing the tab asks first.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const make = async (title: string, body = "") =>
    (await json("/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })).id as string;
  const stored = async (id: string) => (await json(`/api/articles/${id}`)).body as string;

  const formats = await make("格式");
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${formats}`);
  await edit(owner);
  const toolbar = owner.getByRole("toolbar", { name: "格式" });
  await visible(toolbar);
  const editor = owner.locator(".article-body-editing .ProseMirror");
  const press = (name: string) => toolbar.getByRole("button", { name, exact: true }).click();
  const selectLine = () => selectToLineStart(owner, editor);
  // ArrowRight puts the cursor after the selected words
  // (ProseMirror reads a moved selection a moment later; a key before that acts on the selection it last knew)
  const nextLine = async () => {
    await owner.waitForTimeout(100);
    await owner.keyboard.press("ArrowRight");
    await nothingSelected(editor);
    await owner.keyboard.press("Enter");
  };


  // 1. every button puts in its format
  await editor.click();
  await toolbar.getByRole("combobox", { name: "段落格式" }).selectOption({ label: "標題 2" });
  await owner.keyboard.type("小標題");
  await owner.keyboard.press("Enter");
  for (const [text, name] of [["bold words", "粗體"], ["italic words", "斜體"], ["struck words", "刪除線"], ["inline code", "行內程式碼"]] as const) {
    await owner.keyboard.type(text);
    await selectLine();
    await press(name);
    await nextLine();
    await press(name); // the next line starts without it
  }
  await owner.keyboard.type("red words");
  await selectLine();
  await press("文字顏色");
  await toolbar.getByRole("button", { name: "文字顏色：紅" }).click();
  await nextLine();
  await press("文字顏色");
  await toolbar.getByRole("button", { name: "文字顏色：預設" }).click();
  await owner.keyboard.type("a link");
  await selectLine();
  await press("連結");
  const url = toolbar.getByRole("textbox", { name: "網址" });
  await url.fill("https://example.com/page");
  await url.press("Enter");
  await gone(url);
  await nextLine();
  // 提及 starts a mention, as typing [[ does
  await press("提及");
  await visible(owner.locator(".mention-menu"));
  await owner.keyboard.press("Escape");
  for (let i = 0; i < 2; i++) await owner.keyboard.press("Backspace");
  await press("項目清單");
  await owner.keyboard.type("項目一");
  await owner.keyboard.press("Enter");
  await owner.keyboard.press("Enter");
  await press("編號清單");
  await owner.keyboard.type("第一步");
  await owner.keyboard.press("Enter");
  await owner.keyboard.press("Enter");
  await press("程式碼區塊");
  await owner.keyboard.type("const a = 1;");
  for (let i = 0; i < 3; i++) await owner.keyboard.press("Enter");
  await press("分隔線");
  await press("引言");
  await owner.keyboard.type("一段引言");
  await owner.keyboard.press("Enter");
  await press("引言");
  await press("表格");
  await owner.keyboard.type("格子");

  // 2. the buttons show the formats where the cursor is
  await editor.locator("strong", { hasText: "bold words" }).click();
  const pressed = (name: string) => toolbar.getByRole("button", { name, exact: true }).getAttribute("aria-pressed");
  await eventually(() => pressed("粗體"), "true", "粗體 is on in bold words");
  equal(await pressed("斜體"), "false", "斜體 is off there");
  await editor.locator("h2", { hasText: "小標題" }).click();
  await eventually(() => toolbar.getByRole("combobox", { name: "段落格式" }).inputValue(), "h2", "the heading's level");
  equal(await pressed("粗體"), "false", "粗體 is off in the heading");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-toolbar-desktop.png` });
  // on a desktop every button fits: the row wraps instead of hiding the last ones
  const row = toolbar.locator(".article-toolbar-row");
  equal(await row.evaluate((el) => el.scrollWidth <= el.clientWidth), true, "the desktop toolbar does not hide buttons sideways");
  const rowBox = await row.boundingBox();
  for (const button of await row.locator("button.tool").all()) {
    const box = await button.boundingBox();
    if (!rowBox || !box || box.x + box.width > rowBox.x + rowBox.width + 1) throw new Error(`a toolbar button is cut off: ${await button.getAttribute("aria-label") ?? await button.textContent()}`);
  }

  await owner.getByRole("button", { name: "完成" }).click();
  const read = owner.locator(".article-read .article-body");
  for (const [selector, text] of [
    ["h2", "小標題"], ["strong", "bold words"], ["em", "italic words"], [":is(s, del)", "struck words"], ["code", "inline code"], [".tc-red", "red words"],
    ['a[href="https://example.com/page"]', "a link"], ["ul li", "項目一"], ["ol li", "第一步"], ["pre", "const a = 1;"],
    ["blockquote", "一段引言"], ["table", "格子"],
  ] as const) await visible(read.locator(selector, { hasText: text }));
  equal(await read.locator("hr").count(), 1, "the divider");
  const md = await stored(formats);
  for (const piece of ["## 小標題", "**bold words**", "*italic words*", "~~struck words~~", "`inline code`", "{{red|red words}}", "[a link](https://example.com/page)", "- 項目一", "1. 第一步", "```", "---", "> 一段引言", "| 格子"]) {
    if (!md.includes(piece)) throw new Error(`markdown misses ${piece}: ${md}`);
  }

  // 4. on a phone the toolbar scrolls sideways and the page does not
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${formats}?edit`);
  const phoneBar = phone.getByRole("toolbar", { name: "格式" });
  await visible(phoneBar);
  equal(await phoneBar.locator(".article-toolbar-row").evaluate((el) => el.scrollWidth > el.clientWidth), true, "the toolbar is wider than the phone");
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "the page does not scroll sideways");
  const last = phoneBar.getByRole("button", { name: "圖片／影片" });
  await last.scrollIntoViewIfNeeded();
  const box = (await last.boundingBox())!;
  equal(box.x + box.width <= 375 && box.height >= 40, true, "the last button can be reached and tapped");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/article-toolbar-phone.png` });
  await phone.context().close();

  // 5. typing sends nothing; 完成 saves once
  const saving = await make("存檔", "原本的字");
  const saves: string[] = [];
  owner.on("request", (r) => { if (r.method() === "PATCH" && r.url().endsWith(`/api/articles/${saving}`)) saves.push(r.url()); });
  await owner.goto(`${h.baseUrl}/read/${saving}`);
  await edit(owner);
  await editor.click();
  await caretToEnd(owner, editor);
  await owner.keyboard.type("，加上一句");
  await visible(owner.getByRole("status").getByText("尚未存到伺服器"));
  await owner.waitForTimeout(3000);
  equal(saves.length, 0, "nothing sent while typing");
  equal(await stored(saving), "原本的字", "the server still has the old words");
  await owner.getByRole("button", { name: "完成" }).click();
  await visible(read.getByText("原本的字，加上一句"));
  equal(saves.length, 1, "完成 saves once");
  equal(await stored(saving), "原本的字，加上一句", "saved on 完成");

  // 6. Ctrl/⌘ S saves too, and stays in the editor
  await edit(owner);
  await editor.click();
  await caretToEnd(owner, editor);
  await owner.keyboard.type("，再一句");
  await owner.keyboard.press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  equal(saves.length, 2, "Ctrl/⌘ S saves");
  equal(await stored(saving), "原本的字，加上一句，再一句", "saved on Ctrl/⌘ S");

  // 8. leaving the page asks only while something is not saved
  let asked = 0;
  owner.on("dialog", (d) => { if (d.type() === "beforeunload") { asked++; void d.dismiss(); } });
  await owner.keyboard.type("！");
  await owner.close({ runBeforeUnload: true });
  await eventually(async () => asked, 1, "the browser asks before leaving unsaved words");
  equal(owner.isClosed(), false, "staying keeps the page");
  await owner.keyboard.press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  await owner.close({ runBeforeUnload: true });
  await eventually(async () => owner.isClosed(), true, "a saved article leaves without asking");
  equal(asked, 1, "no question once saved");

  // 7. a tab that dies before 完成 leaves a draft on this device: offered when the article is opened again
  const context = owner.context();
  const writer = await context.newPage();
  await writer.goto(`${h.baseUrl}/read/${saving}`);
  await edit(writer);
  const writerEditor = writer.locator(".article-body-editing .ProseMirror");
  await writerEditor.click();
  await caretToEnd(writer, writerEditor);
  await writer.keyboard.type("（草稿）");
  await writer.waitForTimeout(1000);
  await writer.close(); // no beforeunload: like a crash
  equal(await stored(saving), "原本的字，加上一句，再一句！", "the draft never reached the server");
  // what this device keeps of it (the editor's draft, in localStorage)
  const draftKept = (page: Page) => page.evaluate((id) => localStorage.getItem(`think.articleDraft.${id}`) !== null, saving);
  const reopened = await context.newPage();
  await reopened.goto(`${h.baseUrl}/read/${saving}`);
  const offer = reopened.getByRole("region", { name: "沒存的草稿" });
  await visible(offer);
  if (SHOTS) await reopened.screenshot({ path: `${SHOTS}/article-draft-offer.png` });
  await offer.getByRole("button", { name: "接著編輯" }).click();
  await visible(reopened.locator(".article-body-editing .ProseMirror", { hasText: "（草稿）" }));
  await visible(reopened.getByRole("status").getByText("尚未存到伺服器"));
  await reopened.getByRole("button", { name: "完成" }).click();
  await visible(reopened.locator(".article-read .article-body").getByText("原本的字，加上一句，再一句！（草稿）"));
  equal(await stored(saving), "原本的字，加上一句，再一句！（草稿）", "the draft saved on 完成");
  await reopened.reload();
  await visible(reopened.getByRole("heading", { name: "存檔", level: 1 }));
  equal(await draftKept(reopened), false, "no draft kept on this device once saved");
  // (the offer comes a moment after the article: by now it would be there)
  await reopened.waitForTimeout(300);
  equal(await reopened.getByRole("region", { name: "沒存的草稿" }).count(), 0, "no draft offered once saved");

  // … or thrown away
  await edit(reopened);
  await reopened.locator(".article-body-editing .ProseMirror").click();
  await caretToEnd(reopened, reopened.locator(".article-body-editing .ProseMirror"));
  await reopened.keyboard.type("不要了");
  await reopened.waitForTimeout(1000);
  const again = await context.newPage();
  await reopened.close();
  await again.goto(`${h.baseUrl}/read/${saving}`);
  const offer2 = again.getByRole("region", { name: "沒存的草稿" });
  await offer2.getByRole("button", { name: "丟掉草稿" }).click();
  await gone(offer2);
  await again.reload();
  await visible(again.getByRole("heading", { name: "存檔", level: 1 }));
  equal(await draftKept(again), false, "the draft is gone from this device");
  await again.waitForTimeout(300);
  equal(await again.getByRole("region", { name: "沒存的草稿" }).count(), 0, "the draft is not offered again");
  equal(await stored(saving), "原本的字，加上一句，再一句！（草稿）", "throwing the draft away leaves the server alone");

  // 9. opening another article while editing saves the one being edited
  await make("另一篇", "別的內容");
  await again.reload();
  await edit(again);
  await again.locator(".article-body-editing .ProseMirror").click();
  await caretToEnd(again, again.locator(".article-body-editing .ProseMirror"));
  await again.keyboard.type("，換頁前");
  await again.getByRole("navigation", { name: "目錄" }).getByText("另一篇").click();
  await visible(again.getByRole("heading", { name: "另一篇", level: 1 }));
  await eventually(() => stored(saving), "原本的字，加上一句，再一句！（草稿），換頁前", "saved when leaving for another article");

  // 10. a word being picked in an input method (注音, 拼音) is left alone: what the page does meanwhile (the first
  // keystroke turning the status to 尚未存到伺服器, the tree read again on coming back to the tab) never reaches
  // ProseMirror, whose updates mid-composition can end the composition on macOS. Deleting in the word (the input
  // method's Backspace) is no Backspace to the editor: nothing writes the selection back to the page meanwhile,
  // which ends the composition on macOS
  const ime = await make("注音", "第一段");
  const typer = await context.newPage();
  await typer.goto(`${h.baseUrl}/read/${ime}?edit`);
  const imeEditor = typer.locator(".article-body-editing .ProseMirror");
  await visible(imeEditor);
  await imeEditor.click();
  await caretToEnd(typer, imeEditor);
  await typer.evaluate(() => {
    const ed = (document.querySelector(".article-body-editing .ProseMirror") as unknown as { editor: { setOptions(o: unknown): void } }).editor;
    const w = window as unknown as { reapplied: number };
    w.reapplied = 0;
    const setOptions = ed.setOptions.bind(ed);
    ed.setOptions = (o) => { w.reapplied++; setOptions(o); };
  });
  const selectionWrites = () => typer.evaluate(() => {
    const w = window as unknown as { selectionWrites?: number };
    if (w.selectionWrites === undefined) {
      w.selectionWrites = 0;
      const proto = Selection.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
      for (const name of ["collapse", "setBaseAndExtent", "addRange", "removeAllRanges", "extend", "setPosition"]) {
        const was = proto[name]!;
        proto[name] = function (this: Selection, ...a: unknown[]) { w.selectionWrites!++; return was.apply(this, a); };
      }
    }
    return w.selectionWrites;
  });
  const cdp = await context.newCDPSession(typer);
  const compose = (text: string) => cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await compose("ㄓ");
  await visible(typer.getByRole("status").getByText("尚未存到伺服器"));
  await compose("ㄓㄨ");
  await typer.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await typer.waitForTimeout(1000);
  await compose("ㄓㄨㄥ");
  await selectionWrites();
  await typer.locator(".article-body-editing .ProseMirror").dispatchEvent("keydown", { key: "Backspace", code: "Backspace", keyCode: 229, isComposing: true });
  await compose("ㄓㄨ");
  await visible(imeEditor.getByText("第一段ㄓㄨ", { exact: true }));
  await compose("ㄓㄨㄥ");
  equal(await selectionWrites(), 0, "deleting in the word writes no selection to the page");
  equal(await imeEditor.evaluate((el) => (el as unknown as { editor: { view: { composing: boolean } } }).editor.view.composing), true, "still picking the word");
  await cdp.send("Input.insertText", { text: "中" });
  await visible(imeEditor.getByText("第一段中"));
  equal(await typer.evaluate(() => (window as unknown as { reapplied: number }).reapplied), 0, "nothing re-applied to the editor while composing");

  await quoteColors(h, make, stored);
  await textBackgrounds(h, make, stored, json);
  await opensAtTheEnd(h, make, stored);
}

/** 20–24. 編輯 goes to the end of the article: scrolled there, the caret after its last word */
async function opensAtTheEnd(h: Harness, make: (title: string, body?: string) => Promise<string>, stored: (id: string) => Promise<string>) {
  const long = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 段，這是一篇很長的文章。`).join("\n\n");
  const inEditor = (page: Page, text: string) => page.locator(".article-body-editing .ProseMirror p", { hasText: text });
  const atTheEnd = async (page: Page, last: string) => {
    await page.locator(".article-body-editing .ProseMirror-focused").waitFor();
    await eventually(() => inEditor(page, last).evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight;
    }), true, "the last paragraph is on the screen");
  };

  // 20. a long article read from its top: 編輯 shows its last paragraph, and typing goes on after it
  const id = await make("很長的文章", `${long}\n\n最後一段`);
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${id}`);
  await visible(owner.locator(".article-read .article-body").getByText("第 1 段", { exact: false }).first());
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/edit-end-before.png` });
  await edit(owner);
  await atTheEnd(owner, "最後一段");
  await visible(owner.getByRole("button", { name: "完成" }));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/edit-end-desktop.png` });
  await owner.keyboard.type("，接著寫");
  await owner.getByRole("button", { name: "完成" }).click();
  await eventually(() => stored(id), `${long}\n\n最後一段，接著寫`, "typed at the end");

  // 21. the E key does the same
  await owner.goto(`${h.baseUrl}/read/${id}`);
  await visible(owner.locator(".article-read .article-body").getByText("第 1 段", { exact: false }).first());
  await owner.keyboard.press("e");
  await atTheEnd(owner, "最後一段，接著寫");
  await owner.context().close();

  // 22. pictures that arrive after the editor opened do not push the end off the screen
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="500"><rect width="600" height="500" fill="#ccd"/></svg>`;
  const slow = await h.newPage({ loggedIn: true });
  await slow.route("**/api/images/**", async (route) => {
    await new Promise((r) => setTimeout(r, 800));
    await route.fulfill({ contentType: "image/svg+xml", body: svg }).catch(() => {});
  });
  const pictures = await make("有圖的文章", `${long}\n\n${Array.from({ length: 4 }, (_, i) => `![](/api/images/${String(i).repeat(8)}-0000-4000-8000-000000000000)`).join("\n\n")}\n\n圖的後面`);
  await slow.goto(`${h.baseUrl}/read/${pictures}?edit`);
  await slow.locator(".article-body-editing .ProseMirror-focused").waitFor();
  await eventually(() => slow.locator(".article-body-editing .ProseMirror img[src*='/api/images/']").evaluateAll((all) => all.filter((el) => (el as HTMLImageElement).naturalHeight > 0).length), 4, "the pictures arrived");
  await atTheEnd(slow, "圖的後面");
  await slow.context().close();

  // 23. on a phone too
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${id}?edit`);
  await atTheEnd(phone, "最後一段，接著寫");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/edit-end-phone.png` });
  await phone.context().close();

  // 24. an article that ends with a code block: typed on the line under it, not in the code
  const code = await make("最後是程式碼", "開頭\n\n```\necho 1\n```");
  const coder = await h.newPage({ loggedIn: true });
  await coder.goto(`${h.baseUrl}/read/${code}?edit`);
  await coder.locator(".article-body-editing .ProseMirror-focused").waitFor();
  await coder.keyboard.type("程式碼下面");
  await coder.getByRole("button", { name: "完成" }).click();
  await eventually(() => stored(code), "開頭\n\n```\necho 1\n```\n\n程式碼下面", "typed under the code");
  await coder.context().close();
}

/** 16–19. 文字底色: part of the text with a background, stored as `=={yellow}…==` */
async function textBackgrounds(h: Harness, make: (title: string, body?: string) => Promise<string>, stored: (id: string) => Promise<string>,
  json: (path: string, init?: RequestInit) => Promise<any>) {
  const id = await make("底色", "稀疏向量只看字面\n\n稠密嵌入看語義");
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${id}`);
  await edit(owner);
  const toolbar = owner.getByRole("toolbar", { name: "格式" });
  const editor = owner.locator(".article-body-editing .ProseMirror");
  await owner.locator(".article-body-editing .ProseMirror-focused").waitFor();
  const pick = async (button: string, name: string) => {
    await toolbar.getByRole("button", { name: button, exact: true }).click();
    await toolbar.getByRole("button", { name, exact: true }).click();
  };
  const select = async (text: string) => {
    await editor.locator("p", { hasText: text }).click();
    await owner.keyboard.press("End");
    await selectToLineStart(owner, editor);
  };

  // 16. select words, 文字底色 → 黃: the words have a yellow background, kept after 完成 and a reload
  await select("稀疏向量");
  await pick("文字底色", "文字底色：黃");
  await visible(editor.locator(".tb-yellow", { hasText: "稀疏向量只看字面" }));

  // 17. words may have a color and a background both: red words on green
  await select("稠密嵌入");
  await pick("文字顏色", "文字顏色：紅");
  await pick("文字底色", "文字底色：綠");
  await visible(editor.locator(".tb-green .tc-red", { hasText: "稠密嵌入看語義" }));
  if (process.env.E2E_SHOTS) {
    await toolbar.getByRole("button", { name: "文字底色", exact: true }).click();
    await owner.screenshot({ path: `${process.env.E2E_SHOTS}/text-background-toolbar.png` });
    await toolbar.getByRole("button", { name: "文字底色", exact: true }).click();
  }
  await owner.getByRole("button", { name: "完成" }).click();
  await eventually(() => stored(id), "=={yellow}稀疏向量只看字面==\n\n=={green}{{red|稠密嵌入看語義}}==", "stored with its backgrounds");
  await owner.reload();
  const read = owner.locator(".article-read .article-body");
  await visible(read.locator(".tb-yellow", { hasText: "稀疏向量只看字面" }));
  await visible(read.locator(".tb-green .tc-red", { hasText: "稠密嵌入看語義" }));
  equal(await read.locator(".tb-yellow").evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(254, 240, 138)", "a yellow background");
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/text-background-read.png` });

  // 18. search finds the words, not the markers
  const found = await json(`/api/search?q=${encodeURIComponent("稠密嵌入看語義")}`);
  equal(JSON.stringify(found).includes(id), true, "the words are searched");

  // 19. 無底色 takes the background off, the words and their color stay
  await edit(owner);
  await owner.locator(".article-body-editing .ProseMirror-focused").waitFor();
  await select("稠密嵌入");
  await pick("文字底色", "無底色");
  await owner.getByRole("button", { name: "完成" }).click();
  await eventually(() => stored(id), "=={yellow}稀疏向量只看字面==\n\n{{red|稠密嵌入看語義}}", "the background taken off");
  await owner.context().close();
}

/** 11–15. a quote can have a color, stored as GitHub's alert marker (`> [!CAUTION]`) */
async function quoteColors(h: Harness, make: (title: string, body?: string) => Promise<string>, stored: (id: string) => Promise<string>) {
  const shown = (page: Page) => page.locator(".article-body:not(.article-body-editing) blockquote");
  const startEditing = async (page: Page, id: string) => {
    await page.goto(`${h.baseUrl}/read/${id}`);
    await edit(page);
    // the editor puts the cursor at its end once it is ready: click into the quote after that, not before
    await page.locator(".article-body-editing .ProseMirror-focused").waitFor();
    await page.locator(".article-body-editing .ProseMirror blockquote").click();
  };
  const pick = async (page: Page, name: string) => {
    const bar = page.getByRole("toolbar", { name: "格式" });
    const button = bar.getByRole("button", { name: "引言顏色", exact: true });
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await bar.getByRole("button", { name: `引言顏色：${name}` }).click();
  };
  const done = (page: Page) => page.getByRole("button", { name: "完成" }).click();

  // 11. the cursor in a quote: 引言顏色 picks red, kept after 完成 and a reload
  const quoted = await make("引言", "開頭\n\n> 一段引言\n\n結尾");
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${quoted}`);
  await edit(owner);
  await owner.locator(".article-body-editing .ProseMirror p", { hasText: "開頭" }).click();
  equal(await owner.getByRole("button", { name: "引言顏色", exact: true }).count(), 0, "no quote color outside a quote");
  await owner.locator(".article-body-editing .ProseMirror blockquote").click();
  await pick(owner, "紅");
  await visible(owner.locator('.article-body-editing blockquote[data-quote="red"]'));
  await done(owner);
  await eventually(() => stored(quoted), "開頭\n\n> [!CAUTION]\n> 一段引言\n\n結尾", "stored as a red alert");
  await owner.reload();
  await visible(shown(owner).and(owner.locator('[data-quote="red"]')));
  equal((await shown(owner).innerText()).trim(), "一段引言", "the marker is not shown");
  equal(await shown(owner).evaluate((el) => getComputedStyle(el).borderLeftColor), "rgb(209, 54, 47)", "a red line");

  // 12. 預設 takes the color off; turning the quote back into a paragraph takes it off too
  await startEditing(owner, quoted);
  await pick(owner, "預設");
  await done(owner);
  await eventually(() => stored(quoted), "開頭\n\n> 一段引言\n\n結尾", "the marker is gone");
  await startEditing(owner, quoted);
  await pick(owner, "紫");
  await owner.getByRole("toolbar", { name: "格式" }).getByRole("button", { name: "引言", exact: true }).click();
  await done(owner);
  await eventually(() => stored(quoted), "開頭\n\n一段引言\n\n結尾", "no quote, no color");

  // 13. a colored quote written by the API (the CLI, the connector) shows in its color, without the marker
  const written = await make("寫好的", "前面\n\n> [!NOTE]\n> 從 **CLI** 寫的\n\n後面");
  await owner.goto(`${h.baseUrl}/read/${written}`);
  await visible(shown(owner).and(owner.locator('[data-quote="blue"]')));
  equal((await shown(owner).innerText()).trim(), "從 CLI 寫的", "the marker is not shown");
  await visible(shown(owner).locator("strong", { hasText: "CLI" }));

  // 14. bold that ends in punctuation right before Chinese (`**拼字錯誤：**當變數`, CJK-friendly emphasis): bold in
  // the reader and in the editor, and the same markdown after 完成
  const cjk = await make("中文粗體", "**拼字錯誤：**當變數，這是**「重點」**的意思");
  await owner.goto(`${h.baseUrl}/read/${cjk}`);
  const body = owner.locator(".article-body:not(.article-body-editing)");
  await visible(body.locator("strong", { hasText: "拼字錯誤：" }));
  await visible(body.locator("strong", { hasText: "「重點」" }));
  equal((await body.innerText()).trim(), "拼字錯誤：當變數，這是「重點」的意思", "no ** left");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/cjk-bold-reader.png` });
  await edit(owner);
  const editing = owner.locator(".article-body-editing .ProseMirror");
  await visible(editing.locator("strong", { hasText: "拼字錯誤：" }));
  await editing.click();
  await caretToEnd(owner, editing);
  await owner.keyboard.type("。");
  await owner.keyboard.press("ControlOrMeta+b");
  await owner.keyboard.type("再一次：");
  await owner.keyboard.press("ControlOrMeta+b");
  await owner.keyboard.type("沒問題");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/cjk-bold-editor.png` });
  await done(owner);
  await eventually(() => stored(cjk), "**拼字錯誤：**當變數，這是**「重點」**的意思。**再一次：**沒問題", "stored as it was, the typed bold too");
  await visible(body.locator("strong", { hasText: "再一次：" }));

  if (SHOTS) {
    const all = await make("五種引言", ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"].map((m) => `> [!${m}]\n> ${m} 的引言`).join("\n\n") + "\n\n> 預設的引言");
    await owner.goto(`${h.baseUrl}/read/${all}`);
    await visible(owner.locator('blockquote[data-quote="red"]'));
    await owner.screenshot({ path: `${SHOTS}/quote-colors-reader.png` });
    await edit(owner);
    await owner.locator(".article-body-editing .ProseMirror blockquote").first().click();
    await owner.getByRole("button", { name: "引言顏色", exact: true }).click();
    await owner.screenshot({ path: `${SHOTS}/quote-colors-picker.png` });
    await owner.getByRole("button", { name: "完成" }).click();
  }

  // 15. on a phone the toolbar has 引言顏色 too
  const onPhone = await make("手機的引言", "> 手機上的引言\n\n結尾");
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  // (a phone opens the editor from ⋯; ?edit opens it straight away)
  await phone.goto(`${h.baseUrl}/read/${onPhone}?edit`);
  await phone.locator(".article-body-editing .ProseMirror blockquote").click();
  await pick(phone, "綠");
  await done(phone);
  await eventually(() => stored(onPhone), "> [!TIP]\n> 手機上的引言\n\n結尾", "picked on a phone");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/quote-colors-phone.png` });
  await phone.context().close();
  await owner.context().close();
}

async function edit(page: Page) {
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  await visible(page.getByRole("textbox", { name: "標題" }));
}
