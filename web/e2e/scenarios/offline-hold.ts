import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";
import { offline, settled, shot, siteDoor, titles, turnOn } from "../site-door";

const pick = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "更多動作" }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

/** 留在這台裝置 (離線閱讀 Task 4, docs/adr/0143-keep-on-this-device.md): what the owner puts there stays, until taken off */
export async function run(h: Harness) {
  const door = await siteDoor(h);
  const make = async (title: string) => (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body: `${title}的內文` }) })).json() as { id: string }).id;
  try {
    const [mine, other] = [await make("要留的文章"), await make("路過的文章")];
    const page = await h.newPage({ loggedIn: true, device: "phone" });
    // off: nothing to choose
    await page.goto(`${door.url}/read/${mine}`);
    await visible(page.getByText("要留的文章的內文"));
    await page.getByRole("button", { name: "更多動作" }).click();
    await visible(page.getByRole("menuitem", { name: "複製連結" }));
    equal(await page.getByRole("menuitem", { name: "留在這台裝置" }).count(), 0, "not offered while 離線閱讀 is off");

    await turnOn(page, door.url);
    await page.goto(`${door.url}/read/${mine}`);
    await visible(page.getByText("要留的文章的內文"));
    await page.getByRole("button", { name: "更多動作" }).click();
    await visible(page.getByRole("menuitem", { name: "留在這台裝置" }));
    await shot(page, "offline-hold-menu");
    await page.getByRole("menuitem", { name: "留在這台裝置" }).click();
    await visible(page.getByText("已留在這台裝置，沒有網路也讀得到。"));
    await shot(page, "offline-held");

    // fifty others read since: still there, the one read longest ago of them gone
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((done) => { const r = indexedDB.open("think-offline"); r.onsuccess = () => done(r.result); });
      const tx = db.transaction(["articles", "texts"], "readwrite");
      for (let i = 0; i < 50; i++) {
        const at = Date.now() + i;
        tx.objectStore("articles").put({ id: `filler-${i}`, place: "docs", title: `墊檔 ${i}`, version: 1, savedAt: Date.now() + 60_000, readAt: at, bytes: 10 });
        tx.objectStore("texts").put({ html: "<p>x</p>", highlights: [] }, `filler-${i}`);
      }
      await new Promise((done) => { tx.oncomplete = done; });
      db.close();
    });
    await page.goto(`${door.url}/read/${other}`);
    await eventually(async () => (await titles(page))!.includes("路過的文章"), true, "another read");
    const all = (await titles(page))!;
    equal([all.length, all.includes("要留的文章"), all.includes("墊檔 0")], [51, true, false], "fifty read last, and the one put there");

    await settled(page);
    await page.goto(`${door.url}/settings/reading`);
    await visible(page.getByText(/留了 51 篇（1 篇是你留的）/));
    await page.getByText(/圖片最多 200 MB/).scrollIntoViewIfNeeded();
    await shot(page, "offline-hold-settings");
    await door.shut();
    await page.goto(`${door.url}/`);
    await visible(offline(page));
    await visible(page.getByRole("region", { name: /留在這台裝置的文章/ }).getByRole("link", { name: /要留的文章/ }));
    await visible(page.getByRole("region", { name: /最近讀過的文章/ }).getByRole("link", { name: /路過的文章/ }));
    await shot(page, "offline-hold-list");
    await page.getByRole("link", { name: /要留的文章/ }).click();
    await visible(page.getByText("要留的文章的內文"));
    await door.open();

    // taken off: gone from the device, and the page still showing it does not put it back
    await page.goto(`${door.url}/read/${mine}`);
    await visible(page.getByText("要留的文章的內文"));
    await page.waitForTimeout(1000);
    await pick(page, "從這台裝置拿掉");
    await visible(page.getByText("已從這台裝置拿掉。"));
    equal((await titles(page))!.includes("要留的文章"), false, "taken off");
    await page.goto(`${door.url}/inbox`);
    await gone(page.locator(".article-read"));
    equal((await titles(page))!.includes("要留的文章"), false, "still off once left");
  } finally {
    await door.shut().catch(() => {});
  }
}
