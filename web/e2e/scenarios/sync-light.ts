import type { Page, Route } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { createSpace, syncLight } from "../fixtures";

const SHOTS = process.env.E2E_SHOTS;

/** what the server says about the backup to R2; e2e has none, so each case answers for the server */
type Fake = { backup: object };
const fine = {
  enabled: true, snapshotAt: Date.now() - 3_600_000, snapshotError: null, verifiedAt: Date.now() - 3_500_000, verifyError: null,
  filesPending: 0, filesFailing: 0, fileError: null, problems: [],
  usage: null, usageError: null, usageLimit: 10 * 1024 ** 3,
};

async function fake(page: Page, state: Fake) {
  const answer = (body: () => object) => (r: Route) => r.fulfill({ json: body() });
  await page.route("**/api/settings/backup", answer(() => state.backup));
}

export async function run(h: Harness) {
  const s = await createSpace(h, "同步燈號");

  // 1. the owner's light is the dot on 設定's gear, at the ribbon's foot; a click opens 設定, whose 同步與備份 says how
  // the backup is doing
  {
    const page = await h.newPage({ loggedIn: true });
    const state: Fake = { backup: fine };
    await fake(page, state);
    await page.goto(h.baseUrl);
    const light = syncLight(page);
    await visible(light.and(page.locator('[data-tone="ok"]')));
    const ribbon = page.getByRole("navigation", { name: "功能列" });
    equal(await ribbon.locator(".sync-light").count(), 1, "the light is in the ribbon");
    // the dot is on 設定's gear, the only thing at the ribbon's foot (2026-11-18: no cloud, no 帳號)
    equal(await ribbon.locator(".ribbon-end a").count(), 1, "only the gear at the foot");
    equal(await ribbon.getByRole("link", { name: "帳號" }).count(), 0, "帳號 is in 設定");
    await visible(light.locator("svg"));
    await visible(light.locator(".sync-dot"));
    await light.click();
    await page.waitForURL(`${h.baseUrl}/settings`);
    // 同步與備份 is a part of 設定, with the light's word beside it
    const part = page.getByRole("navigation", { name: "設定的分類" }).getByRole("link", { name: /^同步與備份/ });
    await visible(part.locator('[data-tone="ok"]'));
    await part.click();
    await page.waitForURL(`${h.baseUrl}/settings/backup`);
    await visible(page.getByRole("heading", { name: "同步與備份", level: 2 }));
    // the old address comes here
    await page.goto(`${h.baseUrl}/sync`);
    await page.waitForURL(`${h.baseUrl}/settings/backup`);
    const box = page.getByRole("group", { name: "備份" });
    for (const line of ["每日快照", "還原測試", "全部已備份"]) await visible(box.getByText(line, { exact: false }));
    equal(await syncLight(page).getAttribute("aria-current"), "page", "the light is marked while its page is open");

    // 2. its colour follows the state: yellow without R2, red with a problem, saying why
    state.backup = { ...fine, enabled: false };
    await page.reload();
    await visible(syncLight(page).and(page.locator('[data-tone="warn"][aria-label="設定（同步狀態：沒有設定備份到 Cloudflare R2）"]')));
    state.backup = { ...fine, problems: ["snapshot_failed"], snapshotError: "403 SignatureDoesNotMatch" };
    await page.reload();
    await visible(syncLight(page).and(page.locator('[data-tone="error"][aria-label="設定（同步狀態：每日快照失敗：403 SignatureDoesNotMatch）"]')));
    await visible(page.getByRole("alert", { name: "備份有問題" }).getByText("每日快照失敗：403 SignatureDoesNotMatch"));

    // 3. 立即備份: the button waits while it runs, then the snapshot's time is now; a failure says why
    const stamp = (t: number) => new Date(t).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" });
    state.backup = { ...fine, snapshotAt: Date.now() - 30 * 3_600_000 };
    await page.reload();
    // (each press waits here until the case answers it, once the request has come)
    const waiting: ((body: object) => void)[] = [];
    await page.route("**/api/backup/now", async (r) => {
      const body = await new Promise<object>((ok) => { waiting.push(ok); });
      await r.fulfill({ json: body });
    });
    const answerNow = async (body: object) => {
      await eventually(async () => waiting.length, 1, "立即備份 asks the server");
      waiting.shift()!(body);
    };
    await page.getByRole("button", { name: "立即備份" }).click();
    await visible(page.getByRole("button", { name: "備份中…" }).and(page.locator(":disabled")));
    const done = { ...fine, snapshotAt: Date.now() };
    state.backup = done;
    await answerNow(done);
    await visible(page.getByText("已備份。"));
    await visible(page.getByRole("group", { name: "備份" }).getByText(stamp(done.snapshotAt)));
    await visible(page.getByRole("button", { name: "立即備份" }).and(page.locator(":enabled")));
    await page.getByRole("button", { name: "立即備份" }).click();
    const failed = { ...done, snapshotError: "R2 PUT 403", problems: ["snapshot_failed"] };
    state.backup = failed;
    await answerNow(failed);
    await visible(page.getByRole("alert").getByText("沒有備份成功：R2 PUT 403"));
    await visible(syncLight(page).and(page.locator('[data-tone="error"]')));

    // 4. without R2 the button cannot be pressed, and the page says where it is set up (the real server: 409 backup_off)
    state.backup = { ...fine, enabled: false };
    await page.reload();
    await visible(page.getByText(/這台伺服器沒有設定備份到 Cloudflare R2，資料沒有任何備份/));
    await visible(page.getByRole("button", { name: "立即備份" }).and(page.locator(":disabled")));
    await page.unroute("**/api/backup/now");
    const off = await page.request.post(`${h.baseUrl}/api/backup/now`);
    equal(`${off.status()} ${await off.text()}`, '409 {"error":"backup_off"}', "the e2e server has no R2");

    // R2 用量: no bar without R2
    equal(await page.getByRole("group", { name: "R2 用量" }).count(), 0, "no usage without R2");

    // R2 用量 a. the share of the free 10 GB, its three parts and when it was measured
    const MB = 1024 ** 2, GB = 1024 ** 3;
    const measured = (db: number, snapshots: number, files: number, minutesAgo = 12) =>
      ({ at: Date.now() - minutesAgo * 60_000, total: db + snapshots + files, db, snapshots, files, other: 0 });
    state.backup = { ...fine, usage: measured(317 * MB, 635 * MB, 276 * MB) };
    await page.reload();
    const usage = page.getByRole("group", { name: "R2 用量" });
    await visible(usage.and(page.locator('[data-tone="ok"]')));
    equal(await usage.getByRole("progressbar").getAttribute("aria-valuenow"), "12", "12% of the free 10 GB");
    for (const text of ["1.2 GB", "／ 10 GB 免費額度", "持續備份 317 MB", "每日快照 635 MB", "圖片、書與影片 276 MB", "12 分鐘前量的"]) {
      await visible(usage.getByText(text, { exact: false }).first());
    }
    const widths = await usage.locator(".r2-bar span").evaluateAll((spans) => spans.map((s) => s.getBoundingClientRect().width));
    const bar = (await usage.getByRole("progressbar").boundingBox())!.width;
    equal(Math.round((widths.reduce((a, b) => a + b, 0) / bar) * 100), 12, "the filled part is 12% of the bar");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/sync-usage.png`, fullPage: true });

    // R2 用量 b. yellow past 80%; red past 10 GB, saying by how much
    state.backup = { ...fine, usage: measured(1 * GB, 4.6 * GB, 3.3 * GB) };
    await page.reload();
    await visible(usage.and(page.locator('[data-tone="warn"]')));
    await visible(usage.getByText("快用完免費額度了", { exact: false }));
    state.backup = { ...fine, usage: measured(1 * GB, 5.6 * GB, 3.8 * GB) };
    await page.reload();
    await visible(usage.and(page.locator('[data-tone="over"]')));
    equal(await usage.getByRole("progressbar").getAttribute("aria-valuenow"), "104", "104%");
    await visible(usage.getByText("已超過免費額度 0.4 GB", { exact: false }));
    equal(await syncLight(page).getAttribute("data-tone"), "ok", "the light does not follow the usage");

    // R2 用量 c. not measured yet
    state.backup = fine;
    await page.reload();
    await visible(usage.getByText("還在計算用量…"));
    equal(await usage.getByRole("progressbar").count(), 0, "no bar before the first measure");

    // R2 用量 d. a failed measure keeps the last numbers and their time, saying why
    state.backup = { ...fine, usage: measured(317 * MB, 635 * MB, 276 * MB, 180), usageError: "R2 LIST: 403 AccessDenied" };
    await page.reload();
    await visible(usage.getByRole("alert").getByText("這次沒有量到用量：R2 LIST: 403 AccessDenied"));
    await visible(usage.getByText("上次量：3 小時前"));
    equal(await usage.getByRole("progressbar").getAttribute("aria-valuenow"), "12", "the last numbers stay");

    // R2 用量 e. (多帳號 case 9) another account's page: only its own backups, no free 10 GB bar
    state.backup = { ...fine, usageLimit: null, usage: measured(40 * MB, 80 * MB, 12 * GB) };
    await page.reload();
    await visible(usage.getByText("（這個帳號的備份）"));
    await visible(usage.getByText("12.1 GB", { exact: false }));
    equal(await usage.getByRole("progressbar").count(), 0, "no bar on another account");
    equal(await usage.getByText("免費額度", { exact: false }).count(), 0, "no free storage on another account");
    await visible(usage.getByText("圖片、書與影片", { exact: false }));

    // 5. it reads the state again when the tab is shown again: red from a problem, green once the problem is gone
    // (without the tab shown again it would next ask in 30 seconds)
    state.backup = { ...fine, problems: ["snapshot_failed"], snapshotError: "403 SignatureDoesNotMatch" };
    await page.reload();
    await visible(syncLight(page).and(page.locator('[data-tone="error"]')));
    state.backup = fine;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await visible(syncLight(page).and(page.locator('[data-tone="ok"]')));

    // 6. a canvas says nothing about saving itself: the light is grey while saving, red when the server does not take it
    await page.goto(`${h.baseUrl}/s/${s}`);
    await visible(syncLight(page, "saved"));
    equal(await page.locator(".canvas-title").getByRole("status").count(), 0, "no save status by the space's name");
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    let fail = false;
    await page.route("**/api/spaces/*/elements", async (r) => {
      if (r.request().method() !== "PUT") return r.continue();
      if (fail) return r.abort();
      await held;
      return r.continue();
    });
    await page.getByRole("button", { name: "新增便利貼" }).click();
    await page.locator(".card-editor .tiptap").fill("存檔中的卡");
    await page.keyboard.press("Escape");
    await visible(syncLight(page, "saving").and(page.locator('[data-tone="busy"]')));
    for (const text of ["儲存中", "未儲存", "已存", "已同步"]) {
      equal(await page.locator(".canvas-title").getByText(text).count(), 0, `the canvas title has no ${text}`);
    }
    release();
    await visible(syncLight(page, "saved").and(page.locator('[data-tone="ok"]')));
    fail = true;
    await page.getByRole("button", { name: "新增便利貼" }).click();
    await page.locator(".card-editor .tiptap").fill("存不進去的卡");
    await page.keyboard.press("Escape");
    await visible(syncLight(page, "error").and(page.locator('[data-tone="error"][aria-label*="未儲存"]')));
    equal(await page.locator(".canvas-title").getByText("未儲存").count(), 0, "the canvas title has no 未儲存");
    fail = false;
    await visible(syncLight(page, "saved"));
    await page.context().close();
  }

  // 7. on a phone the light is the dot on the header's gear, and on a canvas (no header) beside the space's name; a tap opens 設定
  {
    const page = await h.newPage({ loggedIn: true, device: "phone" });
    await fake(page, { backup: fine });
    await page.goto(h.baseUrl);
    const header = page.locator(".site-header");
    await visible(header.locator(".sync-light"));
    await header.locator(".sync-light").tap();
    await page.waitForURL(`${h.baseUrl}/settings`);
    // a phone's 設定 is the list; 同步與備份 is a page of its own, with ‹ 設定 back
    await page.getByRole("navigation", { name: "設定的分類" }).getByRole("link", { name: /^同步與備份/ }).tap();
    await page.waitForURL(`${h.baseUrl}/settings/backup`);
    await visible(page.getByRole("group", { name: "備份" }).getByText("全部已備份"));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings-backup-phone.png` });
    await page.getByRole("link", { name: "設定", exact: true }).tap();
    await page.waitForURL(`${h.baseUrl}/settings`);
    await visible(page.getByRole("navigation", { name: "設定的分類" }).getByRole("link", { name: "閱讀" }));
    equal(await page.getByRole("group", { name: "備份" }).count(), 0, "the list alone");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings-phone-list.png` });
    await page.goto(`${h.baseUrl}/s/${s}`);
    await visible(page.locator(".canvas-title .sync-light"));
    await page.locator(".canvas-title .sync-light").tap();
    await page.waitForURL(`${h.baseUrl}/settings`);
    await visible(page.getByRole("link", { name: /^同步與備份/ }));
    await page.context().close();
  }
}
