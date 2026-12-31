import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";
import { offline, settled, shot, siteDoor } from "../site-door";

const DAY = 86_400_000;

/** everything on the device this feature keeps, as someone looking through the browser would find it; null: no database at all */
const onDevice = (page: Page) => page.evaluate(async () => {
  if (!(await indexedDB.databases()).some((d) => d.name === "think-offline")) return null;
  const db = await new Promise<IDBDatabase>((done, fail) => { const r = indexedDB.open("think-offline"); r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
  const out: Record<string, unknown[]> = {};
  for (const name of db.objectStoreNames) out[name] = await new Promise((done) => { const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => done(r.result); });
  db.close();
  return out as { articles: { id: string; title: string; readAt: number }[]; texts: unknown[]; meta: unknown[] };
});
const titles = async (page: Page) => (await onDevice(page))?.articles.map((a) => a.title).sort() ?? null;
const nothing = async (page: Page) => { const d = await onDevice(page); return !d || Object.values(d).every((all) => all.length === 0); };

const box = (page: Page) => page.getByRole("checkbox", { name: /沒有網路時也能讀/ });
async function turnOn(page: Page, url: string) {
  await page.goto(`${url}/settings/reading`);
  await box(page).check();
  await visible(page.getByText("這台裝置留了 0 篇"));
}
/** the words drawn as highlights on the page */
const drawn = (page: Page) => page.evaluate(() => [...(CSS.highlights.get("think-hl-yellow") ?? [])].map((r) => r.toString()));

/** 離線閱讀 Task 2 (docs/adr/0141-offline-articles.md): the articles read are read again with no network, and go when they must */
export async function run(h: Harness) {
  const door = await siteDoor(h);
  const make = async (title: string, body: string) => (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })).json() as { id: string }).id;
  try {
    const other = await make("另一篇筆記", "另一篇的內文");
    const id = await make("讀過的文章", `第一段。\n\n這一句被畫了線，後面還有字。\n\n提到 [[${other}|舊名字]]。\n\n![外面的圖](https://pictures.example/a.png)`);
    await h.api("/api/highlights", { method: "POST", body: JSON.stringify({ quote: "這一句被畫了線", color: "yellow", doc: { kind: "article", id }, locator: { kind: "article", start: 4, prefix: "第一段。", suffix: "，後面還有字。" } }) });
    const mail = (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "收件匣的文章", body: "還沒放到文件的內文" }) })).json()) as { article: { id: string } };

    // 1. off (as it is until turned on): an article is read, and nothing of it is on the device
    const page = await h.newPage({ loggedIn: true, device: "phone" });
    await page.goto(`${door.url}/read/${id}`);
    await visible(page.getByText("第一段。"));
    await settled(page);
    await page.waitForTimeout(1500);
    equal(await onDevice(page), null, "no database on the device");

    // 2. turned on: what is read is kept, and read again with no network, its highlights drawn
    await turnOn(page, door.url);
    await shot(page, "offline-settings");
    await page.goto(`${door.url}/read/${id}`);
    await eventually(() => drawn(page), ["這一句被畫了線"], "the highlight, online");
    await eventually(() => titles(page), ["讀過的文章"], "kept");
    const mailId = mail.article.id;
    await page.goto(`${door.url}/inbox/read/${mailId}`);
    await visible(page.getByText("還沒放到文件的內文"));
    await eventually(() => titles(page), ["收件匣的文章", "讀過的文章"], "the inbox's too");

    await door.shut();
    await page.goto(`${door.url}/`);
    await visible(offline(page));
    await visible(page.getByText("2 篇"));
    await shot(page, "offline-list");
    await page.getByRole("link", { name: /讀過的文章/ }).click();
    await visible(page.getByRole("heading", { name: "讀過的文章" }));
    await visible(page.getByText("第一段。"));
    await visible(page.getByText("另一篇筆記"));
    equal(await drawn(page), ["這一句被畫了線"], "the highlight, offline");
    await visible(page.getByRole("img", { name: "圖片：連上網路後才看得到" }));

    // 3. only read: no way to edit or highlight, and it says so
    await visible(page.getByText(/現在離線。這是.*只能讀；連上網路後才能編輯和畫線/));
    equal(await page.getByRole("button").count(), 0, "nothing to press");
    await page.locator(".article-body p").first().selectText();
    await page.waitForTimeout(400);
    equal(await page.locator(".selection-menu, .highlight-menu, [role=toolbar]").count(), 0, "no menu on selected words");
    await shot(page, "offline-article");
    // what it mentions was never read here
    await page.getByText("另一篇筆記").click();
    await visible(page.getByText(/這一頁沒有留在這台裝置/));
    await page.goBack();
    await visible(page.getByText("第一段。"));

    // changed elsewhere meanwhile: back online the article stays until asked, and then it is the new one
    const { version } = await (await h.api(`/api/articles/${id}`)).json() as { version: number };
    await h.api(`/api/articles/${id}`, { method: "PATCH", body: JSON.stringify({ base: version, body: "在別台改過的內文" }) });
    await door.open();
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const latest = page.getByRole("button", { name: "換成最新的內容" });
    await visible(latest);
    await visible(page.getByText("第一段。"));
    await shot(page, "offline-back");
    await latest.click();
    await visible(page.getByText("在別台改過的內文"));

    // the network goes with the site open: an article read before opens from the device, in the page
    await page.goto(`${door.url}/inbox`);
    await visible(page.getByText("收件匣的文章"));
    // (the article's code is downloaded ahead once the page is idle: shell/preload.ts)
    await eventually(() => page.evaluate(() => performance.getEntriesByType("resource").some((r) => /\/InboxArticle-.*\.js/.test(r.name))), true, "the article page's code");
    await page.waitForTimeout(500);
    await door.shut();
    await page.getByRole("link", { name: "閱讀", exact: true }).or(page.getByRole("button", { name: "閱讀", exact: true })).click();
    await visible(page.getByText(/現在離線。這是/));
    await visible(page.getByText("還沒放到文件的內文"));
    await shot(page, "offline-in-page");
    await door.open();
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await latest.click();
    await gone(latest);
    await visible(page.getByText("還沒放到文件的內文"));

    // 4. the fifty-first takes the place of the one read longest ago
    await eventually(() => titles(page), ["收件匣的文章", "讀過的文章"], "two kept");
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((done) => { const r = indexedDB.open("think-offline"); r.onsuccess = () => done(r.result); });
      const tx = db.transaction(["articles", "texts"], "readwrite");
      for (let i = 0; i < 48; i++) {
        tx.objectStore("articles").put({ id: `filler-${i}`, place: "inbox", title: `墊檔 ${i}`, savedAt: 1000 + i, readAt: 1000 + i, bytes: 10 });
        tx.objectStore("texts").put({ html: "<p>x</p>", highlights: [] }, `filler-${i}`);
      }
      await new Promise((done) => { tx.oncomplete = done; });
      db.close();
    });
    await page.goto(`${door.url}/read/${other}`);
    await visible(page.getByText("另一篇的內文"));
    await eventually(async () => (await titles(page))!.includes("另一篇筆記"), true, "the new one kept");
    const left = (await titles(page))!;
    equal([left.length, left.includes("墊檔 0"), left.includes("墊檔 1"), left.includes("讀過的文章")], [50, false, true, true], "the one read longest ago went");

    // deleted here: gone from the device too
    await h.api(`/api/articles/${other}`, { method: "DELETE" });
    await page.goto(`${door.url}/read/${id}`);
    await eventually(async () => (await titles(page))!.includes("另一篇筆記"), false, "deleted, so not kept");

    // 5. thirty days without the server: cleared as it is opened, before anything is shown
    const without = (days: number) => page.evaluate(async (at) => {
      const db = await new Promise<IDBDatabase>((done) => { const r = indexedDB.open("think-offline"); r.onsuccess = () => done(r.result); });
      const tx = db.transaction("meta", "readwrite");
      tx.objectStore("meta").put(at, "reached");
      await new Promise((done) => { tx.oncomplete = done; });
      db.close();
    }, Date.now() - days * DAY);
    await page.waitForTimeout(1000);
    await door.shut();
    await without(29);
    await page.reload();
    await visible(page.getByText("在別台改過的內文"));
    await without(31);
    await page.reload();
    await visible(page.getByText("這台裝置還沒有留下文章"));
    equal(await page.locator("body").innerText().then((t) => t.includes("改過")), false, "nothing of it shown");
    equal(await nothing(page), true, "nothing on the device");
    await door.open();

    // 6. turned off, signed out, or the session over: gone at once
    const readAgain = async () => {
      await page.goto(`${door.url}/read/${id}`);
      await eventually(async () => (await titles(page))?.includes("讀過的文章") ?? false, true, "kept again");
    };
    await readAgain();
    await page.goto(`${door.url}/settings/reading`);
    await visible(page.getByText("這台裝置留了 1 篇"));
    await page.getByRole("button", { name: "清掉離線內容" }).click();
    await visible(page.getByText("已經清掉了"));
    equal(await titles(page), [], "cleared, still on");
    await readAgain();
    await page.goto(`${door.url}/settings/reading`);
    await box(page).uncheck();
    await eventually(() => nothing(page), true, "turned off");

    await turnOn(page, door.url);
    await readAgain();
    // (the session is over: the next thing asked of the server says so)
    await page.context().clearCookies();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await eventually(() => nothing(page), true, "a 401");

    const signedIn = await h.newPage({ loggedIn: true });
    await turnOn(signedIn, door.url);
    await signedIn.goto(`${door.url}/read/${id}`);
    await eventually(() => titles(signedIn), ["讀過的文章"], "kept");
    await settled(signedIn);
    await signedIn.goto(`${door.url}/settings/account`);
    await signedIn.getByRole("button", { name: "登出", exact: true }).click();
    await visible(signedIn.getByText("這裡的內容只有擁有者看得到"));
    equal(await nothing(signedIn), true, "signed out");
    await door.shut();
    await signedIn.goto(`${door.url}/read/${id}`);
    await visible(offline(signedIn));
    equal(await signedIn.locator("body").innerText().then((t) => t.includes("改過")), false, "nothing of the owner's offline either");
  } finally {
    await door.shut().catch(() => {});
  }
}
