import type { Locator, Page } from "playwright-core";
import { eventually } from "./assert";

/**
 * The keys that move the caret in an editor, on the machine the scenarios run on. macOS has its own: ⌘End and Ctrl+End
 * leave the caret where it is there, and Shift+Home selects back to the start of the whole text, not of the line.
 */
const MAC = process.platform === "darwin";

/** to the start of the whole text */
export const TO_START = MAC ? "Meta+ArrowUp" : "Control+Home";
/** to the end of the whole text */
export const TO_END = MAC ? "Meta+ArrowDown" : "Control+End";
/** selects from the caret back to the start of its line */
export const SELECT_TO_LINE_START = MAC ? "Meta+Shift+ArrowLeft" : "Shift+Home";

/**
 * The caret at the end of the article being edited, and staying there. The editor puts the caret at the start as it opens
 * (`autofocus`), a moment later than it can be clicked: on a busy machine that comes after a first press of the key and
 * undoes it, so the key is pressed until the caret holds.
 */
export async function caretToEnd(page: Page, editor: Locator) {
  await eventually(() => editor.evaluate((el) => el.contains(document.activeElement)), true, "the editor has the focus");
  await eventually(async () => {
    await page.keyboard.press(TO_END);
    await page.waitForTimeout(300);
    return editor.evaluate((el) => {
      // (TipTap hangs its editor on the element it edits)
      const ed = (el as unknown as { editor?: { state: { selection: { to: number }; doc: { content: { size: number } } } } }).editor;
      return !!ed && ed.state.selection.to >= ed.state.doc.content.size - 1;
    });
  }, true, "the caret at the end of the article");
}
