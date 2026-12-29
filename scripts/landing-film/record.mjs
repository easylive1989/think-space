// Records film.html into landing/promo.mp4 and its poster: node scripts/landing-film/record.mjs
// Every frame is drawn from its time alone (`render(seconds)`), so a run always gives the same film.
// Needs Chrome (CHROME_PATH, or Playwright's Chromium), ffmpeg, and the network for the fonts.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const FPS = 30;
const POSTER_AT = 3;
const landing = fileURLToPath(new URL("../../landing/", import.meta.url));
const frames = mkdtempSync(join(tmpdir(), "landing-film-"));
const frame = (i) => join(frames, `${String(i).padStart(5, "0")}.jpg`);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(new URL("film.html", import.meta.url).href);
    // the words that are typed later are not in the page yet, so their glyphs are asked for by name
    await page.evaluate(async () => {
      const words = document.body.textContent + window.TYPED;
      const fonts = ["400", "500", "700", "900"].map((w) => `${w} 40px "Noto Sans TC"`).concat('600 40px "Noto Serif TC"');
      const loaded = await Promise.all(fonts.map((f) => document.fonts.load(f, words)));
      if (loaded.some((l) => l.length === 0)) throw new Error("the fonts did not load");
    });
    return page;
  };
  const pages = await Promise.all([1, 2, 3, 4].map(open));
  const count = Math.round((await pages[0].evaluate(() => window.DUR)) * FPS);
  let next = 0;
  await Promise.all(pages.map(async (page) => {
    while (next < count) {
      const i = next++;
      await page.evaluate((t) => window.render(t), i / FPS);
      await page.screenshot({ path: frame(i), type: "jpeg", quality: 95 });
    }
  }));
  const ffmpeg = (...args) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { stdio: "inherit" });
  ffmpeg("-framerate", String(FPS), "-i", join(frames, "%05d.jpg"), "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-vf", "scale=out_color_matrix=bt709:out_range=tv",
    "-movflags", "+faststart", join(landing, "promo.mp4"));
  ffmpeg("-i", frame(POSTER_AT * FPS), "-vf", "scale=1280:-1", "-q:v", "4", join(landing, "promo-poster.jpg"));
  console.log(`${count} frames`);
} finally {
  await browser.close();
  rmSync(frames, { recursive: true, force: true });
}
