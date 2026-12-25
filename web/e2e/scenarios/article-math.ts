import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";
import { caretToEnd, TO_END } from "../keys";

const SHOTS = process.env.E2E_SHOTS;

/**
 * 文章裡的數學公式 (2026-11-30): LaTeX between dollars is drawn on the article's page (`$\sqrt{a}$` a square root,
 * `$$…$$` a formula of its own), one that cannot be read shows its source in red, and money or code is left alone.
 * The editor puts formulas in from its toolbar (with a preview) or as `$…$` is typed, changes one clicked, and keeps
 * the markdown as it was written.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const make = async (title: string, body = "") =>
    (await json("/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })).id as string;
  const stored = async (id: string) => (await json(`/api/articles/${id}`)).body as string;

  // 1. reading: a square root in a line, a formula on its own line
  const body = [
    "根號 $\\sqrt{a}$ 在句子裡。",
    "",
    "$$\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$$",
    "",
    "寫錯的 $\\sqrt{a$ 公式，後面的 **粗體** 照常。",
    "",
    "價錢 $100 和 $200，程式 `$x$`。",
    "",
    "```",
    "echo $y$",
    "```",
  ].join("\n");
  const id = await make("公式", body);
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${id}`);
  const read = owner.locator(".article-read .article-body");
  const root = read.locator("span.math[data-math='inline'] math msqrt");
  await visible(root);
  equal(await root.textContent(), "a", "the square root's inside");
  const block = read.locator("div.math-block math[display='block']");
  await visible(block.locator("mfrac"));
  // drawn as a formula: a root sign, wider than the letter under it, and the block centered
  const [rootBox, letterBox] = [await root.boundingBox(), await root.locator("mi").first().boundingBox()];
  if (!rootBox || !letterBox || rootBox.width <= letterBox.width) throw new Error("the square root has no sign drawn");
  const [blockBox, bodyBox] = [await block.boundingBox(), await read.boundingBox()];
  if (!blockBox || !bodyBox || Math.abs(blockBox.x + blockBox.width / 2 - (bodyBox.x + bodyBox.width / 2)) > 24) throw new Error("the block formula is not centered");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-math-desktop.png` });

  // 2. a formula that cannot be read: its source in red, the rest of the article as it was
  const bad = read.locator(".math-error");
  await visible(bad);
  equal(await bad.textContent(), "$\\sqrt{a$", "the broken formula's source");
  equal(await bad.evaluate((el) => getComputedStyle(el).color), "rgb(185, 28, 28)", "the broken formula is red");
  await visible(read.locator("strong", { hasText: "粗體" }));

  // 5. money and code are not formulas
  equal(await read.locator(".math").count(), 3, "the formulas: the root, the block and the broken one");
  await visible(read.locator("p", { hasText: "價錢 $100 和 $200" }));
  equal(await read.locator("p code").textContent(), "$x$", "inline code keeps its dollars");
  equal((await read.locator("pre code").textContent())?.trim(), "echo $y$", "a code block keeps its dollars");

  // 3. the toolbar's 公式: LaTeX typed with a preview, put in, saved as it was written
  const notes = await make("寫公式", "開頭");
  await owner.goto(`${h.baseUrl}/read/${notes}`);
  await edit(owner);
  const toolbar = owner.getByRole("toolbar", { name: "格式" });
  const editor = owner.locator(".article-body-editing .ProseMirror");
  await editor.click();
  await caretToEnd(owner, editor);
  await owner.keyboard.type(" 根號是 ");
  await toolbar.getByRole("button", { name: "公式", exact: true }).click();
  const tex = toolbar.getByRole("textbox", { name: "LaTeX 公式" });
  // written with its dollars, as an article writes it: taken without them
  await tex.fill("$\\sqrt{a}$");
  await visible(toolbar.locator(".math-preview math msqrt"));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-math-toolbar.png` });
  await toolbar.getByRole("button", { name: "套用" }).click();
  await gone(tex);
  await visible(editor.locator(".math math msqrt"));
  // a formula on its own line
  await owner.keyboard.press(TO_END);
  await owner.keyboard.press("Enter");
  await toolbar.getByRole("button", { name: "公式", exact: true }).click();
  // `$$…$$` is a formula on its own line
  await tex.fill("$$\\frac{1}{2}$$");
  await eventually(() => toolbar.getByRole("button", { name: "獨立一行" }).getAttribute("aria-pressed"), "true", "$$ picks a line of its own");
  await tex.press("Enter");
  await visible(editor.locator(".math-block math mfrac"));
  await owner.getByRole("button", { name: "完成" }).click();
  await visible(read.locator("span.math msqrt"));
  await visible(read.locator("div.math-block mfrac"));
  const saved = await stored(notes);
  for (const piece of ["根號是 $\\sqrt{a}$", "$$\\frac{1}{2}$$"]) if (!saved.includes(piece)) throw new Error(`markdown misses ${piece}: ${saved}`);

  // 4. typing $…$ makes a formula; a formula clicked opens the box on it and is changed
  await edit(owner);
  await editor.click();
  await caretToEnd(owner, editor);
  await owner.keyboard.press("Enter");
  await owner.keyboard.type("打的 $x^2$ 公式");
  await visible(editor.locator(".math msup"));
  // formulas pasted in their dollars, as a chat writes them
  await editor.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", " 貼上 $SE = \\frac{s}{\\sqrt{n}}$ 與 $$\\sqrt{p}$$");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await visible(editor.locator(".math", { has: owner.locator("mfrac") }).filter({ hasText: "SE" }));
  await editor.locator('.math[data-tex="\\\\sqrt{a}"]').click(); // a CSS string: \\ is one backslash
  await eventually(() => tex.inputValue(), "\\sqrt{a}", "the box has the formula clicked");
  await tex.fill("\\sqrt{b}");
  await toolbar.getByRole("button", { name: "套用" }).click();
  await owner.getByRole("button", { name: "完成" }).click();
  await visible(read.locator("span.math msup"));
  const changed = await stored(notes);
  for (const piece of ["根號是 $\\sqrt{b}$", "打的 $x^2$ 公式", "貼上 $SE = \\frac{s}{\\sqrt{n}}$ 與 $\\sqrt{p}$", "$$\\frac{1}{2}$$"]) if (!changed.includes(piece)) throw new Error(`markdown misses ${piece}: ${changed}`);
  if (changed.includes("\\sqrt{a}")) throw new Error(`the formula changed is still there: ${changed}`);

  // an article opened and saved without touching its formulas keeps them as they were written
  await owner.goto(`${h.baseUrl}/read/${id}`);
  await edit(owner);
  await editor.click();
  // (below the code block the article ends with: the line after it may not be there yet, and the caret would stay in the code)
  await eventually(async () => {
    await owner.keyboard.press(TO_END);
    return editor.evaluate((el) => el.lastElementChild?.tagName === "P" && el.lastElementChild.contains(getSelection()!.anchorNode));
  }, true, "the caret on the last line");
  await owner.keyboard.press("Enter");
  await owner.keyboard.type("最後一行");
  await owner.getByRole("button", { name: "完成" }).click();
  await visible(read.locator("p", { hasText: "最後一行" }));
  const again = await stored(id);
  for (const piece of ["$\\sqrt{a}$", "$$\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$$", "$\\sqrt{a$", "$100 和 $200", "`$x$`", "echo $y$"]) {
    if (!again.includes(piece)) throw new Error(`markdown misses ${piece}: ${again}`);
  }
}

async function edit(page: Page) {
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  await visible(page.getByRole("textbox", { name: "標題" }));
}
