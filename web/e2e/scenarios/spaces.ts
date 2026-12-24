import type { Locator } from "playwright-core";
import sharp from "sharp";
import { equal, eventually, gone, visible } from "../assert";
import { createSpace } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

export async function run(h: Harness) {
  // a visitor: nothing is public
  const visitor = await h.newPage();
  await visitor.goto(h.baseUrl);
  await visible(visitor.getByText("這裡的內容只有擁有者看得到"));
  await visitor.getByRole("link", { name: "登入" }).click();

  // wrong then right password
  await visitor.getByLabel("密碼").fill("nope");
  await visitor.getByRole("button", { name: "登入", exact: true }).click();
  await visible(visitor.getByText("密碼錯誤"));
  await visitor.getByLabel("密碼").fill(h.password);
  await visitor.getByRole("button", { name: "登入", exact: true }).click();
  const owner = visitor;
  // the site starts in the inbox, where the logo leads too; 白板 is an area like the others
  await owner.waitForURL(`${h.baseUrl}/inbox`);
  const ribbon = owner.getByRole("navigation", { name: "功能列" });
  equal(await ribbon.getByRole("link", { name: /^收件匣/ }).getAttribute("aria-current"), "page", "the inbox is where the site starts");
  await ribbon.getByRole("link", { name: "白板", exact: true }).click();
  await owner.waitForURL(`${h.baseUrl}/spaces`);
  await ribbon.getByRole("link", { name: "Think Space 首頁" }).click();
  await owner.waitForURL(`${h.baseUrl}/inbox`);
  await ribbon.getByRole("link", { name: "白板", exact: true }).click();
  await owner.waitForURL(`${h.baseUrl}/spaces`);
  await visible(owner.getByText("還沒有白板，建立第一個吧"));

  // create, rename, persist
  await owner.getByRole("button", { name: "新增白板" }).click();
  const dialog = owner.getByRole("dialog", { name: "新增白板" });
  await dialog.getByRole("textbox", { name: "名稱" }).fill("測試書");
  await dialog.getByRole("button", { name: "建立" }).click();
  await gone(dialog);
  const row = owner.locator(".shelf-sections").getByRole("listitem").filter({ hasText: "測試書" });
  await visible(row.getByText("剛剛更新"));
  // rename from the edit dialog, under the cover's ⋯
  await row.getByRole("button", { name: "編輯「測試書」" }).click();
  const edit = owner.getByRole("dialog", { name: "編輯白板" });
  await edit.getByRole("textbox", { name: "名稱" }).fill("測試書 2");
  await edit.getByRole("button", { name: "儲存" }).click();
  await gone(edit);
  await owner.reload();
  const book = (name: string) => owner.getByRole("link", { name, exact: true });
  await visible(book("測試書 2"));

  // a cover image on the shelf, until it is removed
  const coverPng = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#3a7" } }).png().toBuffer();
  await owner.getByRole("button", { name: "編輯「測試書 2」" }).click();
  await edit.getByLabel("選擇封面圖片").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: coverPng });
  await visible(edit.getByRole("img", { name: "封面預覽" }));
  await edit.getByRole("button", { name: "儲存" }).click();
  await gone(edit);
  const coverImage = (page: typeof owner) => page.getByRole("link", { name: "測試書 2", exact: true }).locator("img.cover-image");
  await visible(coverImage(owner));
  await owner.waitForFunction(() => (document.querySelector("img.cover-image") as HTMLImageElement | null)?.naturalWidth! > 0);
  await owner.getByRole("button", { name: "編輯「測試書 2」" }).click();
  await edit.getByRole("button", { name: "移除封面" }).click();
  await edit.getByRole("button", { name: "儲存" }).click();
  await gone(coverImage(owner));

  // delete with confirmation, from the edit dialog: the book itself only offers its ⋯ (編輯)
  owner.on("dialog", (d) => d.accept());
  equal(await row.getByRole("button", { name: /刪除/ }).count(), 0, "no 刪除 on the book");
  await row.getByRole("button", { name: "編輯「測試書 2」" }).click();
  await edit.getByRole("button", { name: "刪除白板" }).click();
  await gone(edit);
  await gone(book("測試書 2"));

  // another one, from the dialog
  await owner.getByRole("button", { name: "新增白板" }).click();
  await dialog.getByRole("textbox", { name: "名稱" }).fill("公開的書");
  await dialog.getByRole("button", { name: "建立" }).click();
  await gone(dialog);

  // a phone: the areas along the bottom, a one-line header, and a canvas left the whole screen
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/spaces`);
  await visible(phone.getByRole("link", { name: "公開的書", exact: true }));
  const tabs = phone.getByRole("navigation", { name: "分頁列" });
  await visible(tabs);
  equal(await tabs.getByRole("link").allInnerTexts(), ["收件匣", "文件", "書庫", "白板", "卡片"], "tabs");
  // 搜尋 is in the header (the tab bar's until 2026-12-12)
  equal(await tabs.getByRole("button").count(), 0, "no 搜尋 on the tab bar");
  await visible(phone.locator(".site-header").getByRole("button", { name: "搜尋" }));
  equal(await tabs.getByRole("link", { name: "白板" }).getAttribute("aria-current"), "page", "Space tab current");
  equal(await phone.locator(".app-ribbon").isVisible(), false, "no ribbon on a phone");
  const header = phone.locator(".site-header");
  equal(await header.evaluate((el) => el.getBoundingClientRect().height < 70), true, "one-line header");
  equal(await header.getByRole("button").count(), 1, "one header button: 搜尋");
  equal(await header.getByRole("link").evaluateAll((as) => as.map((a) => a.getAttribute("aria-label")).filter(Boolean)),
    ["Think Space 首頁", "設定（同步狀態：沒有設定備份到 Cloudflare R2）"], "header icons: the logo home, 設定 with the sync dot");
  equal(await header.locator(".header-title").innerText(), "白板", "the header names the page, as on the other areas");
  // the last of the page clears the tab bar
  await phone.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const tabTop = (await tabs.boundingBox())!.y;
  const lastBook = (await phone.locator(".shelf-sections .space-row").last().boundingBox())!;
  equal(lastBook.y + lastBook.height <= tabTop, true, "last book above the tab bar");
  await tabs.getByRole("link", { name: "文件" }).click();
  await phone.waitForURL(/\/read$/);
  equal(await tabs.getByRole("link", { name: "文件" }).getAttribute("aria-current"), "page", "文件 tab current");
  await visible(header.getByText("文件", { exact: true }));
  // the reading area is the window's height less the tab bar: nothing scrolls under it
  equal(await phone.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, "/read fits above the tab bar");
  // iOS zooms in on a field under 16px as it is focused, and stays zoomed in: every page then scrolls sideways and the
  // tab bar slips under Safari's toolbar. A touch screen's fields are 16px, those styled smaller too (a probe of each)
  const smallFields = (page = phone) => page.evaluate(() => {
    const probe = document.createElement("div");
    probe.innerHTML = '<input><textarea></textarea><select></select><input class="tree-rename">'
      + '<div class="card-settings"><input></div><div class="inbox-filters"><select></select></div>'
      + '<form class="book-page"><input></form>';
    document.body.append(probe);
    const small = [...document.querySelectorAll("input, textarea, select")]
      .filter((f) => parseFloat(getComputedStyle(f).fontSize) < 16).map((f) => f.outerHTML.slice(0, 80));
    probe.remove();
    return small;
  });
  await tabs.getByRole("link", { name: "收件匣" }).click();
  await phone.getByRole("button", { name: "訂閱清單", exact: true }).click();
  await phone.getByRole("navigation", { name: "訂閱" }).getByRole("button", { name: "管理訂閱" }).click();
  const subscribing = phone.getByRole("dialog", { name: "管理訂閱" });
  await visible(subscribing);
  equal(await smallFields(), [], "fields under 16px on a phone");
  await phone.keyboard.press("Escape");
  await gone(subscribing);
  // the subscriptions' drawer is still open under it: Escape again closes it
  await phone.keyboard.press("Escape");
  await phone.getByRole("navigation", { name: "訂閱" }).waitFor({ state: "hidden" });
  // a phone turned sideways is wider than the ribbon needs but too short: still the tab bar
  await phone.setViewportSize({ width: 844, height: 390 });
  await visible(tabs);
  equal(await phone.locator(".app-ribbon").isVisible(), false, "no ribbon on a phone turned sideways");
  await phone.setViewportSize({ width: 375, height: 812 });
  await tabs.getByRole("link", { name: "白板" }).click();
  await phone.getByRole("link", { name: "公開的書", exact: true }).click();
  await visible(phone.locator(".space-name", { hasText: "公開的書" }));
  equal(await phone.locator(".app-tabs").count(), 0, "no tab bar on a canvas");
  await phone.context().close();
  // the login page's password, typed on a phone
  const guest = await h.newPage({ device: "phone" });
  await guest.goto(`${h.baseUrl}/login`);
  await visible(guest.getByLabel("密碼"));
  equal(await smallFields(guest), [], "fields under 16px on a phone's login page");
  await guest.context().close();

  await groups(h);
}

/** groups of boards on the shelf (after the rest: the shelf has just 公開的書 then, ungrouped) */
async function groups(h: Harness) {
  const A = await createSpace(h, "甲書");
  const B = await createSpace(h, "乙書");
  const groupOf = async (id: string) =>
    ((await (await h.api("/api/spaces")).json()) as { id: string; groupId?: string }[]).find((s) => s.id === id)?.groupId ?? null;

  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/spaces`);
  // the cover's link is named just the book
  const book = (name: string) => owner.getByRole("link", { name, exact: true });
  await visible(book("甲書"));
  // before any group the owner has the ungrouped section, with 新增分組 in the index beside it
  equal(await owner.locator(".shelf-section").count(), 1, "only the ungrouped section before any group");

  // a new group shows as an empty section to drop into
  await owner.getByRole("navigation", { name: "分組目錄" }).getByRole("button", { name: "新增分組" }).click();
  const create = owner.getByRole("dialog", { name: "新增分組" });
  await create.getByRole("textbox", { name: "名稱" }).fill("投資");
  await create.getByRole("button", { name: "建立" }).click();
  await gone(create);
  const section = (name: string) => owner.getByRole("region", { name, exact: true });
  await visible(section("投資").getByText("或拖曳白板到這裡"));
  await visible(section("未分組").getByRole("link", { name: "甲書" }));
  const groupId = ((await (await h.api("/api/groups")).json()) as { id: string }[])[0]!.id;

  // drag a book onto the group
  await book("甲書").dragTo(section("投資"));
  await visible(section("投資").getByRole("link", { name: "甲書" }));
  await eventually(() => groupOf(A), groupId, "dragged into the group");

  // or pick the group in the edit dialog
  await section("未分組").getByRole("button", { name: "編輯「乙書」" }).click();
  const edit = owner.getByRole("dialog", { name: "編輯白板" });
  await edit.getByRole("combobox", { name: "分組" }).selectOption({ label: "投資" });
  await edit.getByRole("button", { name: "儲存" }).click();
  await gone(edit);
  await visible(section("投資").getByRole("link", { name: "乙書" }));
  equal(await groupOf(B), groupId, "chosen in the edit dialog");

  // rename from the section's 編輯
  await section("投資").locator(".shelf-section-head").getByRole("button", { name: "編輯" }).click();
  const rename = owner.getByRole("dialog", { name: "編輯分組" });
  await rename.getByRole("textbox", { name: "名稱" }).fill("理財");
  await rename.getByRole("button", { name: "儲存" }).click();
  await gone(rename);
  await visible(section("理財"));

  // the dashed book at the end of a section starts a new space in that group
  await section("理財").getByRole("button", { name: "新增白板到「理財」" }).click();
  const create2 = owner.getByRole("dialog", { name: "新增白板到「理財」" });
  await create2.getByRole("textbox", { name: "名稱" }).fill("丙書");
  await create2.getByRole("button", { name: "建立" }).click();
  await gone(create2);
  await visible(section("理財").getByRole("link", { name: "丙書" }));
  const C = ((await (await h.api("/api/spaces")).json()) as { id: string; name: string }[]).find((s) => s.name === "丙書")!.id;
  equal(await groupOf(C), groupId, "created in the section's group");

  // folding is remembered by this browser
  await section("理財").getByRole("button", { name: "理財", exact: true }).click();
  await gone(section("理財").getByRole("link", { name: "甲書" }));
  await owner.reload();
  await visible(section("理財"));
  equal(await section("理財").getByRole("link").count(), 0, "still folded after a reload");
  await section("理財").getByRole("button", { name: "理財", exact: true }).click();
  await visible(section("理財").getByRole("link", { name: "甲書" }));

  // the index jumps to a section, opening it when folded
  await section("理財").getByRole("button", { name: "理財", exact: true }).click();
  const index = owner.getByRole("navigation", { name: "分組目錄" });
  await index.getByRole("button", { name: /理財/ }).click();
  await visible(section("理財").getByRole("link", { name: "甲書" }));
  await owner.setViewportSize({ width: 1280, height: 500 });
  await index.getByRole("button", { name: /未分組/ }).click();
  // the last section cannot reach the top of a short page; the page scrolls as far as it can
  await eventually(() => owner.evaluate(() => Math.ceil(window.scrollY + innerHeight) >= document.documentElement.scrollHeight),
    true, "scrolled down to the last section");
  // and the keyboard goes on from that section: its title has the focus
  await eventually(() => owner.evaluate(() => document.activeElement?.closest(".shelf-section")?.getAttribute("aria-label") ?? null),
    "未分組", "the section jumped to has the focus");
  await owner.setViewportSize({ width: 1280, height: 720 });

  // beside the ribbon the index is the side column: the ribbon's Space (the area open) hides it and brings it back;
  // narrower it is hidden, opens over the page, and closes once a group is picked
  const hidden = (loc: Locator) => loc.waitFor({ state: "hidden", timeout: 5000 });
  const spacesItem = owner.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: "白板", exact: true });
  const visits = await owner.evaluate(() => history.length);
  await spacesItem.click();
  await hidden(index);
  equal(await owner.evaluate(() => history.length), visits, "no page gone to");
  equal(await spacesItem.getAttribute("aria-expanded"), "false", "the ribbon says it is hidden");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/groups-side-hidden.png` });
  await spacesItem.click();
  await visible(index);
  await owner.setViewportSize({ width: 900, height: 720 });
  await hidden(index);
  await spacesItem.click();
  await visible(index);
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/groups-side-open.png` });
  await index.getByRole("button", { name: /理財/ }).click();
  await hidden(index);
  // the page's own Group button opens it too; a press beside it closes it
  await owner.getByRole("button", { name: "分組", exact: true }).click();
  await visible(index);
  await owner.mouse.click(880, 600);
  await hidden(index);
  await owner.setViewportSize({ width: 1280, height: 720 });
  await visible(index);

  // deleting the group keeps its books, ungrouped
  // from the group's edit dialog: the section head only offers 編輯
  const head = section("理財").locator(".shelf-section-head");
  equal(await head.getByRole("button", { name: "刪除" }).count(), 0, "no 刪除 on the section head");
  await head.getByRole("button", { name: "編輯" }).click();
  const editGroup = owner.getByRole("dialog", { name: "編輯分組" });
  owner.once("dialog", (d) => void d.accept());
  await editGroup.getByRole("button", { name: "刪除分組" }).click();
  await gone(editGroup);
  await gone(section("理財"));
  await visible(book("甲書"));
  equal(await owner.locator(".shelf-section").count(), 1, "back to just the ungrouped section");
  equal([await groupOf(A), await groupOf(B)], [null, null], "books left ungrouped");
}
