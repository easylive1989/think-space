import type { Page } from "playwright-core";
import sharp from "sharp";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";
import { nothing, onDevice, settled, shot, siteDoor, titles, turnOn } from "../site-door";

const drawnImages = (page: Page) => page.locator(".article-body img").evaluateAll((all) => all.map((i) => [(i as HTMLImageElement).currentSrc.split(":")[0], (i as HTMLImageElement).naturalWidth]));

/** the site's pictures of the articles kept (離線閱讀 Task 3): drawn with no network, at most 200 MB, gone with the rest */
export async function run(h: Harness) {
  const door = await siteDoor(h);
  try {
    const picture = async (color: string, width: number) => {
      const png = await sharp({ create: { width, height: 200, channels: 3, background: color } }).png().toBuffer();
      return (await (await h.api("/api/files", { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(png) })).json() as { id: string }).id;
    };
    const make = async (title: string, image: string) => (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body: `${title}內文\n\n![圖](/api/files/${image}/display)\n\n![外面的](https://pictures.example/a.png)` }) })).json() as { id: string }).id;
    const [red, green] = [await picture("#b33", 320), await picture("#3a5", 300)];
    const [first, second] = [await make("有紅圖的", red), await make("有綠圖的", green)];
    const page = await h.newPage({ loggedIn: true, device: "phone" });
    await turnOn(page, door.url);
    const here = async () => (await onDevice(page))!.images!.map((i) => i.id).sort();
    await page.goto(`${door.url}/read/${first}`);
    await eventually(here, [red], "its picture kept, not the one of another site");
    await settled(page);

    await door.shut();
    await page.reload();
    await visible(page.getByText("有紅圖的內文"));
    await eventually(() => drawnImages(page), [["blob", 320]], "drawn from the device");
    equal(await page.getByRole("img", { name: "圖片：連上網路後才看得到" }).count(), 1, "the other site's is a gray box");
    await shot(page, "offline-picture");
    await door.open();

    // past the limit: the pictures of the article read longest ago go, its words stay
    await page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((done) => { const r = indexedDB.open("think-offline"); r.onsuccess = () => done(r.result); });
      const tx = db.transaction("images", "readwrite");
      tx.objectStore("images").put({ id, bytes: 200 * 1024 * 1024 });
      await new Promise((done) => { tx.oncomplete = done; });
      db.close();
    }, red);
    await page.goto(`${door.url}/read/${second}`);
    await eventually(here, [green], "room made for the one being read");
    equal(await titles(page), ["有紅圖的", "有綠圖的"], "both articles' words");

    await page.goto(`${door.url}/settings/account`);
    await page.getByRole("button", { name: "登出", exact: true }).click();
    await visible(page.getByText("這裡的內容只有擁有者看得到"));
    equal(await nothing(page), true, "signed out: no picture either");
    await page.context().close();
  } finally {
    await door.shut().catch(() => {});
  }
}
