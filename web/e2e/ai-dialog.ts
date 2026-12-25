import type { Locator, Page } from "playwright-core";
import { eventually, visible } from "./assert";

/**
 * Enter in 問 AI's box, once it would send: before the page has lent its article or board, or while the message before
 * runs or a file is read, Enter sends nothing and the words stay (送出 cannot be pressed either)
 */
export async function pressSend(page: Page) {
  const dialog = page.locator("dialog.ask-dialog");
  await visible(dialog.locator("button.ask-send[type=submit]:enabled"));
  await dialog.getByRole("textbox", { name: "問題" }).press("Enter");
}

/**
 * AI's one entry (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md): 問 AI's dialog, opened from the floating
 * ✨ of any page. On an article or a board a new conversation is on it (its tag on the box) and can propose changes to
 * it; a message of the dialog's that ends with a proposal closes the dialog, and the page shows what it would change.
 */
export function aiDialog(page: Page) {
  const dialog = page.locator("dialog.ask-dialog");
  const fab = page.getByRole("button", { name: "問 AI", exact: true });
  const box = dialog.getByRole("textbox", { name: "問題" });
  const messages = dialog.locator(".ask-message");
  const proposal = dialog.getByRole("group", { name: "AI 的提議" });
  // (the dialog is not in the page until its ✨ is first pressed: not waited for)
  const isOpen = async () => (await dialog.count()) > 0 && dialog.evaluate((d: HTMLDialogElement) => d.open, undefined, { timeout: 2000 }).catch(() => false);
  const ai = {
    dialog, fab, box, messages, proposal,
    apply: dialog.getByRole("button", { name: "套用", exact: true }),
    reject: dialog.getByRole("button", { name: "拒絕", exact: true }),
    async open() {
      if (!(await isOpen())) await fab.click();
      await visible(dialog);
      // as it has come in (it grows into place)
      // (not one that runs on and on, as a message's running dots)
      await dialog.evaluate((d) => Promise.all(d.getAnimations({ subtree: true })
        .filter((an) => Number.isFinite(Number(an.effect?.getComputedTiming().endTime)))
        .map((an) => an.finished.catch(() => {}))));
    },
    async close() {
      if (await isOpen()) await dialog.locator(".ask-head").getByRole("button", { name: "關閉", exact: true }).click();
      await ai.closed();
    },
    /** opened on the article or board the page shows, once the page has it (a new conversation there is on it) */
    async openHere() {
      await ai.open();
      await visible(dialog.getByRole("heading", { name: "問或請 AI 改這裡" }));
    },
    /** the dialog is shut (it stays in the page, hidden) */
    closed: () => dialog.waitFor({ state: "hidden", timeout: 10_000 }),
    /** types a message and sends it (the dialog opened first) */
    async say(words: string) {
      await ai.open();
      await box.fill(words);
      await pressSend(page);
    },
    /** says it, and waits for its message to end (with a proposal, the dialog has closed: it is opened again) */
    async ask(words: string): Promise<Locator> {
      await ai.open();
      const before = await messages.count();
      await ai.say(words);
      await ended(before + 1);
      await ai.open();
      return messages.last();
    },
    /** what a message did, step by step (✓ 提議改文章 1 處) */
    steps: (at: Locator = messages.last()) => at.locator(".ask-steps li").allTextContents(),
    ended,
  };
  /** the conversation has `n` messages and the last one ended (the dialog may have closed meanwhile) */
  async function ended(n?: number, ms = 20_000) {
    await eventually(async () => {
      if (!(await isOpen())) return true;
      if (n !== undefined && (await messages.count()) < n) return false;
      return (await messages.last().locator(".ask-running").count()) === 0;
    }, true, "the message ran to its end", ms);
    // a message with a proposal closes the dialog when it ends: let it
    await page.waitForTimeout(150);
  }
  return ai;
}
