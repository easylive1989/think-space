import type { Locator, Page } from "playwright-core";

const TIMEOUT = 10_000;

export const visible = (loc: Locator, timeout = TIMEOUT) => loc.first().waitFor({ state: "visible", timeout });
export const gone = (loc: Locator) => loc.first().waitFor({ state: "detached", timeout: TIMEOUT });

export function equal<T>(actual: T, expected: T, what = "value") {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

/** retries `read` until it equals `expected` */
export async function eventually<T>(read: () => Promise<T>, expected: T, what = "value", timeoutMs = TIMEOUT) {
  const end = Date.now() + timeoutMs;
  let last: T | undefined;
  while (Date.now() < end) {
    last = await read();
    if (JSON.stringify(last) === JSON.stringify(expected)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  equal(last, expected, what);
}

/** answers the site's own question before a delete (ui/confirm.tsx) once it is there, and gives its words; fails when none appears */
export async function answer(page: Page, yes = true): Promise<string> {
  const asked = page.locator("dialog.trash-confirm[open]:not([data-leaving])");
  await visible(asked, 5000);
  const words = await asked.locator(".trash-confirm-body").innerText();
  await asked.locator(".modal-actions button").nth(yes ? 1 : 0).click();
  await gone(asked);
  return words;
}
/** the next question is answered yes, whatever asks it (what it leads to is what the scenario checks) */
export const sayYes = (page: Page): void => void nextDialog(page).catch(() => {});

/** the next question's kind: "confirm" for the site's own, or the browser's (beforeunload); it is accepted, and fails when none appears */
export function nextDialog(page: Page, timeoutMs = 5000): Promise<string> {
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("no dialog appeared")), timeoutMs);
    page.once("dialog", (d) => { clearTimeout(timer); ok(d.type()); void d.accept(); });
    answer(page).then(() => { clearTimeout(timer); ok("confirm"); }, () => {});
  });
}
