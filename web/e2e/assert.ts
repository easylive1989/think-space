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

/** the next dialog's type (it is accepted); fails instead of hanging when none appears */
export function nextDialog(page: Page, timeoutMs = 5000): Promise<string> {
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("no dialog appeared")), timeoutMs);
    page.once("dialog", (d) => { clearTimeout(timer); ok(d.type()); void d.accept(); });
  });
}
