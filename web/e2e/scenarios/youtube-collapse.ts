import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

const BODY = (id: string) => `![](https://www.youtube.com/watch?v=${id})

*頻道 · YouTube*

## Transcript

**0:00** · 開場。

**0:12** · 第二段。

**0:30** · 最後一段。
`;

/** nothing of YouTube's is fetched in a test: the thumbnail and the player are refused on this machine */
async function offline(page: Page) {
  await page.route(/(ytimg\.com|youtube-nocookie\.com|youtube\.com)/, (r) => r.abort());
}

/** a YouTube article's video can be folded away, to read only its transcript; it keeps playing, and the choice is kept */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const make = async (title: string, body: string, sourceUrl?: string) =>
    (await json("/api/articles", { method: "POST", body: JSON.stringify({ title, body, sourceUrl }) })).id as string;
  const first = await make("第一支影片", BODY("vid11111111"), "https://www.youtube.com/watch?v=vid11111111");
  const second = await make("第二支影片", BODY("vid22222222"), "https://www.youtube.com/watch?v=vid22222222");
  const note = await make("一般筆記", "只是筆記。");
  const episode = await make("一集 podcast", "節目說明", "https://podcast.example/ep");
  await h.api(`/api/articles/${episode}`, { method: "PATCH", body: JSON.stringify({ audioUrl: "https://podcast.example/ep.mp3" }) });

  const owner = await h.newPage({ loggedIn: true });
  await offline(owner);
  const read = owner.locator(".article-read");
  const dock = read.locator(".article-video-dock");

  // A. opened, the video is shown; folded, only a thin bar is left
  await owner.goto(`${h.baseUrl}/read/${first}`);
  await visible(dock.locator(".article-video-poster"));
  await dock.getByRole("button", { name: "收合影片" }).click();
  equal(await dock.locator(".article-video").isVisible(), false, "the video is folded away");
  await visible(dock.getByRole("button", { name: "顯示影片" }));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/youtube-collapsed.png` });

  // B. kept on this device, for every YouTube article
  await owner.reload();
  await visible(dock.getByRole("button", { name: "顯示影片" }));
  equal(await dock.locator(".article-video").isVisible(), false, "still folded after a reload");
  await owner.goto(`${h.baseUrl}/read/${second}`);
  await visible(dock.getByRole("button", { name: "顯示影片" }));
  equal(await dock.locator(".article-video").isVisible(), false, "folded in another YouTube article too");

  // C. folded, a time in the transcript still plays from there: the player loads out of sight, the bar says where it is
  await read.locator(".transcript-time", { hasText: "0:12" }).click();
  equal(await dock.locator(".article-video iframe").count(), 1, "the player is loaded, though not shown");
  await visible(dock.getByRole("button", { name: "顯示影片" }));
  await visible(dock.locator(".article-video-bar", { hasText: "0:12" }));
  await visible(read.locator("p.transcript-now", { hasText: "第二段" }));

  // shown again: the player that was playing, not a new one; and that is kept too
  await dock.getByRole("button", { name: "顯示影片" }).click();
  await visible(dock.locator(".article-video iframe"));
  await visible(dock.getByRole("button", { name: "收合影片" }));
  await owner.reload();
  await visible(dock.locator(".article-video-poster"));
  await visible(dock.getByRole("button", { name: "收合影片" }));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/youtube-expanded.png` });

  // D. no such button on a note, or on a podcast
  for (const id of [note, episode]) {
    await owner.goto(`${h.baseUrl}/read/${id}`);
    await visible(read.locator(".article-title"));
    equal(await owner.getByRole("button", { name: /收合影片|顯示影片/ }).count(), 0, `${id} has no fold`);
  }

  // F. read in the inbox, the video staying at the top as the transcript is read stays under the inbox's top bar
  const lines = Array.from({ length: 80 }, (_, i) => `**${Math.floor(i / 2)}:${i % 2 ? "30" : "00"}** · 第 ${i + 1} 段。`).join("\n\n");
  const held = await json("/api/inbox/articles", { method: "POST", body: JSON.stringify({
    title: "收件匣裡的影片", sourceUrl: "https://www.youtube.com/watch?v=vid33333333",
    body: `![](https://www.youtube.com/watch?v=vid33333333)\n\n*頻道 · YouTube*\n\n## Transcript\n\n${lines}\n`,
  }) });
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await owner.setViewportSize(size);
    await owner.goto(`${h.baseUrl}/inbox/read/${held.article.id}`);
    const idock = owner.locator(".inbox-article .article-video-dock");
    await visible(idock.locator(".article-video-poster"));
    if (await idock.getByRole("button", { name: "顯示影片" }).count()) await idock.getByRole("button", { name: "顯示影片" }).click();
    await owner.locator(".inbox-article p", { hasText: "第 70 段" }).scrollIntoViewIfNeeded();
    await eventually(async () => {
      const bar = await owner.locator(".inbox-article-top").boundingBox();
      const video = await idock.locator(".article-video").boundingBox();
      return !!bar && !!video && bar.y >= -1 && bar.y < 40 && video.y >= bar.y + bar.height && video.y < bar.y + bar.height + 24;
    }, true, `the video stays just under the top bar (${size.width}px wide)`);
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/youtube-inbox-${size.width}.png` });
    // folded, the thin bar is no wider than the page: nothing scrolls sideways (a phone could, 2026-12-09)
    await idock.getByRole("button", { name: "收合影片" }).click();
    await visible(idock.getByRole("button", { name: "顯示影片" }));
    equal(await owner.evaluate(() => {
      const main = document.querySelector(".inbox-article .reader-main")!;
      return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= window.innerWidth;
    }), true, `the folded video's bar fits the page (${size.width}px wide)`);
    await idock.getByRole("button", { name: "顯示影片" }).click();
  }

  await owner.context().close();
}
