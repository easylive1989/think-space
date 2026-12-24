// Usage: npm run contract:x -w web
//
// A contract test against the live x.com: X's web app is not ours and changes without notice. Clipping a post or
// an X Article relies on marks X draws in its own markup (server/src/infrastructure/web/x-page.ts: the post's own
// time link, lang, data-article-part); when X changes them, clips fall back to the whole page as one jumble again.
// This opens real posts as a logged-out visitor, grabs them exactly as the clipper extension does
// (extension/clip.js) and clips them as the server does (clipPage), and fails when the result is not the post.
// It is not part of `npm test` or `npm run e2e` (it needs the internet and X, and x.com refuses the headless Chrome
// on GitHub's runners): run it on a machine x.com serves, or by hand in .github/workflows/x-contract.yml.
import { chromium, type Page } from "playwright-core";
import { clipPage } from "../../server/src/infrastructure/web/clip";
import { xPostAddress } from "../../server/src/infrastructure/web/x-page";
import { findChrome } from "./harness";

/** the clipper extension's own grab (plain JavaScript, so its shape is written here) */
const EXTENSION_CLIP: string = "../../extension/clip.js";
const { grabPage } = (await import(EXTENSION_CLIP)) as {
  grabPage(o: { href: string }): Promise<{ url: string; title: string; html: string; selection: string | null }>;
};

interface Case {
  name: string;
  url: string;
  /** what the clip must say, and what it must not */
  check(title: string, markdown: string): string[];
}

const CASES: Case[] = [
  {
    name: "an X Article (Lessig, Against AI-shaming)",
    url: "https://x.com/lessig/status/2117700723345338412",
    check: (title, md) => [
      title === "Against AI-shaming" ? "" : `title is "${title}", not "Against AI-shaming"`,
      /^\*.*\(@lessig\) · X\*$/m.test((md.split("\n")[0] ?? "")) ? "" : `first line does not name the author: "${md.split("\n")[0]}"`,
      md.includes("Stop the AI scold") ? "" : "the article's lead is missing",
      md.includes("As AI becomes more pervasive") ? "" : "the article's first paragraph is missing",
      md.split(/\n\n+/).length >= 25 ? "" : `only ${md.split(/\n\n+/).length} paragraphs (the article has 32)`,
      /^\s*[-*] .*As AI becomes/m.test(md) ? "the article is a list item again" : "",
      /Show translation|min read|\bViews\b/.test(md) ? "X's buttons or counts are in the text" : "",
    ],
  },
  {
    name: "a reply (the post it answers is above it on the page)",
    url: "https://x.com/tschoffelen/status/2129147723576222190",
    check: (_title, md) => [
      /^\*.*\(@tschoffelen\) · X\*$/m.test((md.split("\n")[0] ?? "")) ? "" : `first line does not name the author: "${md.split("\n")[0]}"`,
      md.includes("We shame people for using AI badly") ? "" : "the post's text is missing",
      md.includes("Stop the AI scold") ? "the post it answers is in the clip" : "",
      /Show translation|\bViews\b/.test(md) ? "X's buttons or counts are in the text" : "",
    ],
  },
];

async function grab(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  // X draws the post after its scripts run; a logged-out visitor sees it (with a sign-up bar)
  await page.waitForSelector("article", { timeout: 45_000 }).catch(() => {});
  await page.waitForTimeout(3_000);
  return page.evaluate(grabPage, { href: url });
}

const browser = await chromium.launch({ executablePath: findChrome(), args: ["--no-sandbox"] });
const failures: string[] = [];
try {
  for (const c of CASES) {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    try {
      const grabbed = await grab(page, c.url);
      if (!xPostAddress(c.url)) throw new Error("not an address x-page.ts reads");
      if (!/<article[\s>]/.test(grabbed.html)) {
        failures.push(`${c.name}: X showed no post at all (a login wall, a block, or the post is gone): ${c.url}`);
        continue;
      }
      const clip = await clipPage(grabbed.html, c.url);
      const problems = c.check(clip.title, clip.markdown).filter(Boolean);
      if (problems.length) failures.push(`${c.name}: ${problems.join("; ")}\n--- clip ---\n${clip.markdown.slice(0, 1500)}`);
      else console.log(`PASS ${c.name}`);
    } catch (err) {
      failures.push(`${c.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
for (const f of failures) console.log(`FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
