import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";
import { caretToEnd } from "../keys";

const SHOTS = process.env.E2E_SHOTS;
const VIDEO_IN_BODY = /\/api\/videos\/([A-Za-z0-9_-]+)\)/g;

/** a second of a moving canvas, recorded by the browser itself as WebM (Chromium here plays no H.264) */
async function recordClip(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160; canvas.height = 90;
    const g = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((r) => { recorder.onstop = r; });
    recorder.start();
    for (let i = 0; i < 25; i++) {
      g.fillStyle = `hsl(${i * 14} 70% 50%)`;
      g.fillRect(0, 0, 160, 90);
      await new Promise((r) => setTimeout(r, 40));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks, { type: "video/webm" }).arrayBuffer());
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  return Buffer.from(b64, "base64");
}

/** a video uploaded into an article: played by the owner, in ranges (a visitor never gets it: scenario privacy) */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const videoIds = async (id: string) => [...((await json(`/api/articles/${id}`)).body as string).matchAll(VIDEO_IN_BODY)].map((m) => m[1]!);
  const article = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "有影片的文章", body: "第一段" }) })).id as string;

  // 1. the owner uploads a video from the editor: a player in the editor, then in the article
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${article}`);
  const clip = await recordClip(owner);
  await owner.getByRole("button", { name: "編輯", exact: true }).click();
  await owner.locator(".article-body-editing .ProseMirror").click();
  await caretToEnd(owner, owner.locator(".article-body-editing .ProseMirror"));
  await owner.locator('input[aria-label="上傳圖片或影片"]').setInputFiles({ name: "clip.webm", mimeType: "video/webm", buffer: clip });
  await visible(owner.locator('.article-body-editing video[src^="/api/videos/"]'));
  await owner.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
  await eventually(async () => (await videoIds(article)).length, 1, "the video in the saved markdown");
  const [id] = await videoIds(article);
  await owner.getByRole("button", { name: "完成" }).click();
  await plays(owner, `/api/videos/${id}`);
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-video.png` });

  // 2. it is sent in ranges, as players ask
  const part = await h.api(`/api/videos/${id}`, { headers: { range: "bytes=0-3" } });
  equal([part.status, part.headers.get("content-range")], [206, `bytes 0-3/${clip.length}`], "a range of the video");
}

/** the player for that address is in the article and the browser reads the video */
async function plays(page: Page, src: string) {
  const video = page.locator(`.article-read video[src="${src}"]`);
  await visible(video);
  await eventually(async () => video.evaluate((v: HTMLVideoElement) => v.readyState >= 1 && !v.error), true, `${src} plays`);
}
