import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { card, createSpace, getElements, imageElement, putElements, uploadImage } from "../fixtures";
import { focusCanvas, measureFrames } from "../measure";

const photo = (seed: number) =>
  sharp(randomBytes(3000 * 2000 * 3), { raw: { width: 3000, height: 2000, channels: 3 } })
    .blur(2).modulate({ hue: seed * 37 }).jpeg({ quality: 90 }).toBuffer();
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><script>alert(1)</script><rect width="200" height="120" fill="#48c"/></svg>';
const images = async (h: Harness, s: string) => (await getElements(h, s)).filter((e) => e.kind === "image");

/** picks a file with Excalidraw's image tool (shortcut 9) and places it in the middle of the canvas */
async function insertWithTool(page: Page, file: string) {
  // the shortcut is occasionally swallowed while the canvas is busy; try it again rather than fail the run
  for (let attempt = 1; ; attempt++) {
    await page.mouse.click(700, 450);
    await page.keyboard.press("Escape");
    const chooser = page.waitForEvent("filechooser", { timeout: 8000 });
    await page.keyboard.press("9");
    try {
      await (await chooser).setFiles(file);
      break;
    } catch (err) {
      if (attempt === 3) throw err;
    }
  }
  await page.waitForTimeout(500);
  await page.mouse.click(700, 450);
}

export async function run(h: Harness) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-images-"));
  const jpeg = join(dir, "page.jpg");
  writeFileSync(jpeg, await photo(1));
  const svg = join(dir, "logo.svg");
  writeFileSync(svg, SVG);

  // the photo space holds only the image, so after a reload it fills the middle of the view
  const A = await createSpace(h, "照片書");
  const N = await createSpace(h, "筆記書");
  await putElements(h, N, [card("sticky", "筆記", { x: 0, y: 0 })]);
  const page = await h.newPage({ loggedIn: true });
  // Chrome's native picker (File System Access API) cannot be driven by Playwright; without it Excalidraw
  // falls back to <input type=file>, as it does in Safari and Firefox
  await page.addInitScript(() => { delete (window as any).showOpenFilePicker; });
  // a listener all along keeps Playwright catching file choosers: the one waitForEvent sets up just before the key can
  // lose the race with the chooser, which then opens for real (never closing, headless) and blocks every one after it
  page.on("filechooser", () => {});
  await page.goto(`${h.baseUrl}/s/${A}`);
  await visible(page.getByRole("button", { name: "新增便利貼" }));

  // 1. the image tool uploads first, then inserts
  await insertWithTool(page, jpeg);
  await eventually(async () => (await images(h, A)).length, 1, "image elements saved");
  const [img] = await images(h, A);
  const fileId = (img!.data as any).fileId as string;
  equal((img!.data as any).status, "saved", "stored image status");
  const display = await h.api(`/api/files/${fileId}/display`);
  equal([display.status, display.headers.get("content-type")], [200, "image/webp"], "display file");

  // 2. after a reload the canvas asks for the file and gets it
  const response = page.waitForResponse((r) => r.url().endsWith(`/api/files/${fileId}/display`));
  await page.reload();
  const r = await response;
  equal([r.status(), r.headers()["content-type"]], [200, "image/webp"], "display after reload");

  // 3. title, searchable and mentionable (the reload fitted the view to the image; click its middle)
  // the file has come before the canvas draws it, and a click before that selects nothing: click until it is selected
  const imageTitle = page.getByRole("textbox", { name: "圖片標題" });
  for (let attempt = 1; ; attempt++) {
    await page.mouse.click(720, 450);
    try {
      await visible(imageTitle, 1000);
      break;
    } catch (err) {
      if (attempt === 10) throw err;
    }
  }
  await page.getByRole("textbox", { name: "圖片標題" }).fill("第 12 頁照片");
  await page.keyboard.press("Enter");
  await eventually(async () => (await images(h, A))[0]?.text, "第 12 頁照片", "image title saved");

  const search = await h.newPage({ loggedIn: true });
  await search.goto(`${h.baseUrl}/search?q=${encodeURIComponent("12 頁")}`);
  await visible(search.locator(".hit", { hasText: "第 12 頁照片" }).getByText("圖片"));

  const notes = await h.newPage({ loggedIn: true });
  await notes.goto(`${h.baseUrl}/s/${N}`);
  const box = (await notes.locator(".card", { hasText: "筆記" }).boundingBox())!;
  await notes.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await notes.waitForFunction(() => !!document.activeElement?.closest(".card-editor .tiptap"));
  await notes.keyboard.type(" [[第 12");
  await visible(notes.locator(".mention-menu-item", { hasText: "第 12 頁照片" }));

  // 4. a failed upload inserts nothing
  await page.route("**/api/files", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, body: "{}" }) : route.continue()));
  await insertWithTool(page, jpeg);
  await visible(page.getByRole("alert").filter({ hasText: "圖片上傳失敗" }));
  // Excalidraw's own error dialog shows the message we throw, not an HTTP error
  await visible(page.getByRole("dialog").filter({ hasText: "圖片上傳失敗" }));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
  equal((await images(h, A)).length, 1, "image elements after a failed upload");
  await page.unroute("**/api/files");

  // 5. while an upload is slow, the image is not saved yet (the server would refuse it without a file id)
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/api/files", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  const rejected: string[] = [];
  page.on("response", (res) => { if (res.url().includes("/elements") && res.status() === 400) rejected.push(res.url()); });
  await insertWithTool(page, jpeg);
  await page.waitForTimeout(2500);
  equal(rejected, [], "saves the server refused during a slow upload");
  equal((await images(h, A)).length, 1, "image elements while the upload is held");
  release();
  await eventually(async () => (await images(h, A)).length, 2, "image elements after the slow upload");
  await page.unroute("**/api/files");
  equal(rejected, [], "saves the server refused after the slow upload");

  // 6. an image copied from another Excalidraw (its file is a data URL, never uploaded here) is not pasted
  await page.mouse.move(400, 300);
  await page.evaluate(() => {
    const dataURL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const fileId = "f".repeat(40);
    const element = {
      id: "pasted", type: "image", x: 0, y: 0, width: 100, height: 100, angle: 0, strokeColor: "transparent",
      backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100,
      groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false,
      boundElements: null, updated: 1, link: null, locked: false, status: "saved", fileId, scale: [1, 1], crop: null,
    };
    const dt = new DataTransfer();
    dt.setData("text/plain", JSON.stringify({
      type: "excalidraw/clipboard", elements: [element], files: { [fileId]: { id: fileId, mimeType: "image/png", dataURL, created: 1 } },
    }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  });
  await visible(page.getByRole("alert").filter({ hasText: "無法貼上其他地方複製的圖片" }));
  await page.waitForTimeout(1500);
  equal((await images(h, A)).length, 2, "image elements after pasting a foreign image");

  // 7. an svg is stored as a raster image
  const before = new Set((await images(h, A)).map((e) => (e.data as any).fileId as string));
  await insertWithTool(page, svg);
  await eventually(async () => (await images(h, A)).length, 3, "image elements after the svg");
  const svgFile = ((await images(h, A)).find((e) => !before.has((e.data as any).fileId))!.data as any).fileId;
  equal((await h.api(`/api/files/${svgFile}/display`)).headers.get("content-type"), "image/webp", "svg served as");

  // 8. thirty large images still pan smoothly
  const G = await createSpace(h, "大相簿");
  const ids: string[] = [];
  for (let i = 0; i < 30; i++) ids.push(await uploadImage(h, await photo(10 + i)));
  await putElements(h, G, ids.map((id, i) => imageElement(id, (i % 6) * 700, Math.floor(i / 6) * 500)));
  const gallery = await h.newPage({ loggedIn: true });
  await gallery.goto(`${h.baseUrl}/s/${G}`);
  await gallery.waitForLoadState("networkidle");
  await focusCanvas(gallery);
  await gallery.keyboard.press("Shift+1");
  await gallery.waitForTimeout(1000);
  const fps = await measureFrames(gallery, async () => {
    await gallery.mouse.move(720, 450);
    for (let i = 0; i < 90; i++) { await gallery.mouse.wheel(i % 30 < 15 ? 40 : -40, 40); await gallery.waitForTimeout(16); }
  });
  console.log(`images: 30 images, overview pan ${fps.avgFps} fps, worst frame ${fps.worstMs} ms`);
  if (fps.avgFps < 50) throw new Error(`panning 30 images averaged ${fps.avgFps} fps (< 50)`);
}
