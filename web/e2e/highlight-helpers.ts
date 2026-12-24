import type { HighlightColor, HighlightItem } from "@think/shared";
import type { Locator, Page } from "playwright-core";
import type { Harness } from "./harness";

/**
 * The words a reader draws in a colour (or blinks, "focus"), spaces taken out: articles and PDF pages draw highlights
 * with the CSS Custom Highlight API, which leaves the page's elements as they are, so they are read from its registry.
 */
export function painted(page: Page, layer: HighlightColor | "focus"): Promise<string> {
  return page.evaluate((name) => {
    const drawn = CSS.highlights.get(name);
    return drawn ? [...drawn].map((r) => (r as Range).toString()).join("").replace(/\s+/g, "") : "";
  }, `think-hl-${layer}`);
}

/** selects `text` in `scope` (the nth time it is there, counting from 0) as a reader's drag would, across elements */
export async function selectWords(scope: Locator, text: string, nth = 0) {
  await scope.evaluate((root, [text, nth]) => {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    const all = nodes.map((n) => n.data).join("");
    let at = -1;
    for (let i = 0; i <= nth; i++) at = all.indexOf(text, at + 1);
    if (at < 0) throw new Error(`no ${text} to select`);
    // (no named functions in here: tsx would wrap them in a helper the page does not have)
    const range = document.createRange();
    let seen = 0;
    for (const n of nodes) {
      const end = seen + n.data.length;
      if (at >= seen && at < end) range.setStart(n, at - seen);
      if (at + text.length > seen && at + text.length <= end) { range.setEnd(n, at + text.length - seen); break; }
      seen = end;
    }
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
  }, [text, nth] as const);
}

/** selects words within one line by dragging the mouse over them, which takes the focus from an editor */
export async function dragOver(page: Page, scope: Locator, text: string) {
  const box = await scope.evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const at = n.data.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(n, at);
      range.setEnd(n, at + text.length);
      const { left, right, top, height } = range.getBoundingClientRect();
      return { left, right, middle: top + height / 2 };
    }
    throw new Error(`no ${text} to drag over`);
  }, text);
  await page.mouse.move(box.left + 1, box.middle);
  await page.mouse.down();
  await page.mouse.move(box.right - 1, box.middle, { steps: 5 });
  await page.mouse.up();
}

/** the message of the next confirm (it is accepted); fails instead of hanging when none appears */
export function nextConfirm(page: Page, timeoutMs = 5000): Promise<string> {
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("no confirm appeared")), timeoutMs);
    page.once("dialog", (d) => { clearTimeout(timer); ok(d.message()); void d.accept(); });
  });
}

/** a book's or article's highlights, as the owner lists them */
export async function highlightsOf(h: Harness, docId: string): Promise<HighlightItem[]> {
  return (await (await h.api(`/api/highlights?doc=${docId}`)).json()) as HighlightItem[];
}

/** the middle of the first words drawn in a colour, on the screen: where a tap on them goes */
export function paintedAt(page: Page, layer: HighlightColor): Promise<{ x: number; y: number }> {
  return page.evaluate((name) => {
    const range = [...CSS.highlights.get(name)!][0] as Range;
    const box = range.getClientRects()[0]!;
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, `think-hl-${layer}`);
}
