import type { Page } from "playwright-core";

/** average fps and slowest frame while `work` runs */
export async function measureFrames(page: Page, work: () => Promise<void>) {
  // a plain string: tsx would wrap a named function in a __name helper the page does not have
  await page.evaluate(`(() => {
    window.__frames = [];
    window.__measuring = true;
    function tick(t) { window.__frames.push(t); if (window.__measuring) requestAnimationFrame(tick); }
    requestAnimationFrame(tick);
  })()`);
  await work();
  const frames: number[] = await page.evaluate(() => { (window as any).__measuring = false; return (window as any).__frames; });
  const gaps = frames.slice(1).map((t, i) => t - frames[i]!);
  const total = frames[frames.length - 1]! - frames[0]!;
  return { avgFps: Math.round((gaps.length / total) * 1000 * 10) / 10, worstMs: Math.round(Math.max(...gaps)) };
}


/**
 * Clicks an empty spot of the canvas, so its keyboard shortcuts (Shift+1, Ctrl+0…) reach Excalidraw. A fixed spot
 * is not safe: Excalidraw's ? (its keyboard shortcuts' help) sits in the bottom right corner, and a help dialog left
 * open over the canvas takes the wheel and the clicks a measurement means for the canvas.
 */
export async function focusCanvas(page: Page) {
  const spot = await page.evaluate(() => {
    for (let y = window.innerHeight * 0.8; y > window.innerHeight * 0.2; y -= 20) {
      for (let x = window.innerWidth * 0.9; x > window.innerWidth * 0.3; x -= 20) {
        if (document.elementFromPoint(x, y)?.matches("canvas.excalidraw__canvas.interactive")) return { x, y };
      }
    }
    return null;
  });
  if (!spot) throw new Error("no empty spot on the canvas to click");
  await page.mouse.click(spot.x, spot.y);
  if (await page.locator(".HelpDialog, [role=dialog]").count()) throw new Error("a dialog opened over the canvas");
}
