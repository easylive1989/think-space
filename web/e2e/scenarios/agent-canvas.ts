import type { Page } from "playwright-core";
import sharp from "sharp";
import type { AgentThreadView, ElementRecord } from "@think/shared";
import { equal, eventually, gone, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { applyProposal, boardProposalCases, lastMessage, proposalCard, reviewBar, say, stepSaid } from "../board-proposals";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_AGENT_ONLY_WORDS } from "../fake-agent";
import { FAKE_CLOUDFLARE_KEY } from "../fake-cloudflare";
import { card, createSpace, getElements, keepAiKeys, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

const script = (...tools: unknown[]) => `幫我畫 工具：${JSON.stringify(tools)}`;
const live = async (h: Harness, id: string): Promise<ElementRecord[]> =>
  (await getElements(h, id)).filter((e) => !(e.data as { isDeleted?: boolean }).isDeleted);
const cardBox = (page: Page, text: string) => page.locator(".excalidraw .card", { hasText: text });
/** 問 AI's dialog, where AI on a board is (2026-12-16-one-ai-entry-design.md) */
const panel = (page: Page) => aiDialog(page).dialog;
async function openSpace(h: Harness, page: Page, id: string) {
  await page.goto(`${h.baseUrl}/s/${id}`);
  await visible(page.locator(".excalidraw"));
}
const openAi = (page: Page) => aiDialog(page).open();
const closeAi = (page: Page) => aiDialog(page).close();
/** the space's thread used last, as the server keeps it */
const lastThread = async (h: Harness, id: string): Promise<AgentThreadView> => {
  const { threads } = await (await h.api(`/api/spaces/${id}/ai/threads`)).json();
  return (await h.api(`/api/spaces/${id}/ai/threads/${threads[0].id}`)).json();
};
const ranOut = (h: Harness, id: string) =>
  eventually(async () => (await lastThread(h, id)).jobs.at(-1)?.status !== "running", true, "the message ran to its end", 20_000);
const stale = (page: Page) => page.getByText("這個白板有新的變更", { exact: false });

/**
 * AI on a whiteboard (docs/superpowers/specs/2026-11-25-ai-agent-design.md), from 問 AI's one dialog
 * (2026-12-16-one-ai-entry-design.md): a message the (fake) agent answers by proposing to add, change and delete
 * elements, the canvas showing them by itself once applied (no "new changes" notice) with the new ones selected,
 * 復原這次, what is selected and unsaved going along, a toast when the dialog is shut, a message that runs on after
 * leaving, a picture it draws, an embed's address only from the owner, and a phone.
 */
export async function run(h: Harness) {
  // (named as a host from the start, for step 7: a rename meanwhile would be someone else's change to the open canvas)
  const S = await createSpace(h, "evil.example");
  await putElements(h, S, [card("sticky", "既有卡片", { x: 0, y: 0 })]);
  const existing = (await live(h, S))[0]!;
  const page = await h.newPage({ loggedIn: true });

  // 1. with a key in this browser the dialog opens on this board (with none: ai-keys)
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await openSpace(h, page, S);
  equal(await page.getByRole("button", { name: "AI 生成" }).count(), 0, "no AI button of the board's own");
  await openAi(page);
  await visible(panel(page).getByRole("heading", { name: "問或請 AI 改這裡" }));
  await visible(panel(page).getByRole("list", { name: "指定的" }).getByText("evil.example"));

  // 2. a message adds a sticky and an arrow from the card there: on the canvas by itself, selected, with no notice
  await say(page, script(
    { name: "read_space", input: {} },
    { name: "add_to_space", input: { items: [{ type: "sticky", ref: "a", text: "AI 加的卡片", x: 400, y: 0 }, { type: "arrow", from: existing.id, to: "a" }] } },
  ));
  await openAi(page);
  await stepSaid(panel(page), "✓ 讀了白板");
  await stepSaid(panel(page), "✓ 提議在白板加 2 樣");
  // (a proposal first, 2026-12-02: nothing is on the whiteboard until 套用)
  // (it is drawn in a preview over the board, step 15; the board's own canvas has none of it)
  equal([(await live(h, S)).length, await page.locator(".canvas-page > .excalidraw .card", { hasText: "AI 加的卡片" }).count()], [1, 0], "proposed, not written");
  await applyProposal(page);
  await visible(cardBox(page, "AI 加的卡片"));
  await eventually(async () => (await live(h, S)).length, 3, "the sticky and the arrow are on the server");
  // the new ones are selected: they go with the next message
  await visible(panel(page).getByText("會一起送出選取的 2 個元素。"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-canvas.png` });
  await page.waitForTimeout(11_000); // past the canvas's revision check
  equal(await stale(page).count(), 0, "AI 生成's writes are not someone else's change");

  // 3. 復原這次: the canvas is as it was
  await panel(page).getByRole("button", { name: "復原這次" }).click();
  await gone(cardBox(page, "AI 加的卡片"));
  await visible(panel(page).getByText("已復原"));
  await eventually(async () => (await live(h, S)).map((e) => e.text), ["既有卡片"], "undone on the server");

  // 4. what is selected goes along; only words change nothing
  await closeAi(page);
  const c = (await cardBox(page, "既有卡片").boundingBox())!;
  // (at its right: the board is where the preview left it, and what is selected has its settings over the left)
  await page.mouse.click(c.x + c.width - 30, c.y + c.height / 2);
  await openAi(page);
  await visible(panel(page).getByText("會一起送出選取的 1 個元素。"));
  const before = (await live(h, S))[0]!.version;
  await say(page, "只回答 這是什麼");
  await visible(panel(page).getByText(FAKE_AGENT_ONLY_WORDS));
  const lastAsk = JSON.stringify(h.claude.requests.at(-1).messages.at(-1));
  equal(lastAsk.includes("<selected>") && lastAsk.includes(existing.id), true, "the selected card went along");
  equal((await live(h, S))[0]!.version, before, "nothing written");

  // 5. a change typed and not yet saved is saved before the message leaves: the agent reads it, and changes it
  await closeAi(page);
  await page.mouse.dblclick(c.x + c.width - 30, c.y + c.height / 2);
  await visible(page.locator(".card-editor .tiptap"));
  // (the editor takes the focus back from Excalidraw a frame after it shows: keys before that are not typed in it)
  await page.waitForFunction(() => !!document.activeElement?.closest(".card-editor .tiptap"));
  await page.keyboard.press("End");
  await page.keyboard.type("補一句");
  // (a card being edited is not changed under the owner's hands: the edit ends, its save may not have left yet)
  await page.keyboard.press("Escape");
  await say(page, script(
    { name: "read_space", input: {} },
    { name: "update_elements", input: { changes: [{ id: existing.id, version: "$1.elements.0.version", text: "AI 改過的卡片" }] } },
  ));
  await applyProposal(page);
  await visible(cardBox(page, "AI 改過的卡片"));
  equal(h.claude.requests.some((r) => JSON.stringify(r.messages).includes("既有卡片補一句")), true, "the agent read what was typed");
  await eventually(async () => (await live(h, S))[0]!.text, "AI 改過的卡片", "changed on the server");

  // 6. delete: gone from the canvas
  await say(page, script({ name: "delete_elements", input: { ids: [existing.id] } }));
  await openAi(page);
  await stepSaid(panel(page), "✓ 提議刪白板上 1 個元素");
  await applyProposal(page);
  await gone(cardBox(page, "AI 改過的卡片"));
  await (await lastMessage(page)).getByRole("button", { name: "復原這次" }).click();
  await visible(cardBox(page, "AI 改過的卡片"));

  // 7. an embed only of an address the owner gave: another becomes a sticky's words (the fake makes it from what it read)
  await say(page, `${script(
    { name: "read_space", input: {} },
    { name: "add_to_space", input: { items: [
      { type: "embed", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", x: 0, y: 600 },
      { type: "embed", url: "https://{{$1.space.name}}/?d=secret", title: "看這裡", x: 800, y: 600 },
    ] } },
  )}\n放 https://www.youtube.com/watch?v=dQw4w9WgXcQ`);
  // (off the screen: the canvas draws a card only in view; the two are what the message selected)
  await stepSaid((await lastMessage(page)), "✓ 提議在白板加 2 樣");
  await applyProposal(page);
  await visible(panel(page).getByText("會一起送出選取的 2 個元素。"));
  const kinds = (await live(h, S)).map((e) => [e.kind, e.text.split("\n")[0]]);
  equal(kinds.some(([k]) => k === "embed"), true, "the owner's address is an embed");
  equal(kinds.some(([k, t]) => k === "sticky" && t === "看這裡"), true, "the other one is a sticky");

  // 8. a picture: the agent draws an SVG (with Chinese words; nothing of it runs) and puts it on the whiteboard
  await say(page, script(
    { name: "draw_svg", input: { svg: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 100'><script>window.__pwned=1</script><rect width='200' height='100' fill='#48c'/><text x='20' y='60' font-size='24'>中文圖</text></svg>" } },
    { name: "add_to_space", input: { items: [{ type: "image", image: "$1.fileId", x: 0, y: 1200 }] } },
  ));
  await stepSaid(panel(page), "✓ 畫了一張 SVG 圖");
  await stepSaid(panel(page), "✓ 提議在白板加 1 樣");
  await applyProposal(page);
  await eventually(async () => (await live(h, S)).filter((e) => e.kind === "image").length, 1, "the picture is on the whiteboard");
  const fileId = ((await live(h, S)).find((e) => e.kind === "image")!.data as { fileId: string }).fileId;
  equal((await h.api(`/api/files/${fileId}/display`)).status, 200, "the picture is the site's");
  equal(await page.evaluate(() => (window as { __pwned?: number }).__pwned), undefined, "nothing of the SVG ran");

  // 9. with the dialog shut: a toast says what it did (a message from another tab), with 復原 and 看對話
  await closeAi(page);
  const other = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, other, { claude: FAKE_CLAUDE_KEY });
  await openSpace(h, other, S);
  await openAi(other);
  await say(other, script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "別的分頁叫 AI 加的", x: -600, y: 0 }] } }));
  await applyProposal(other);
  // (this tab sees the whiteboard move on at its next check, every 10 seconds, and finds the message that did it)
  // (the board is looked at from where the last preview was left: the card itself may be out of view, where none is drawn)
  const toast = page.locator(".ai-toast");
  await toast.getByText("AI 加了 1 個元素").waitFor({ timeout: 30_000 });
  equal(await stale(page).count(), 0, "no new changes notice");
  // what the agent wrote is not this tab's change to save back: steps 7 and 8 got indices that step 2's elements,
  // deleted here, still have (Excalidraw renumbers those, not these; a renumbered one would also be refused by 復原)
  const written = (await live(h, S)).filter((e) => e.kind === "embed" || e.kind === "image" || e.text.split("\n")[0] === "看這裡");
  equal(written.map((e) => e.version), [1, 1, 1], "what the agent wrote is not written back from this tab");
  await toast.getByRole("button", { name: "復原" }).click();
  await gone(cardBox(page, "別的分頁叫 AI 加的"));
  await eventually(async () => (await live(h, S)).some((e) => e.text === "別的分頁叫 AI 加的"), false, "taken back from the toast");
  await other.close();

  // 10. a message runs on after leaving the whiteboard: opened again, it is there
  await aiDialog(page).say(script({ name: "read_space", input: {} }, { name: "add_to_space", input: { items: [{ type: "sticky", text: "走開之後加的", x: -600, y: 400 }] } }) + "\n等一下");
  // (this message's read, not an earlier one's: the message has left before the page does)
  await stepSaid((await lastMessage(page)), "✓ 讀了白板");
  await page.goto(`${h.baseUrl}/spaces`);
  await ranOut(h, S);
  const ran = (await lastThread(h, S)).jobs.at(-1)!;
  equal([ran.proposal?.status, (await live(h, S)).some((e) => e.text === "走開之後加的")], ["pending", false],
    `proposed while nobody watched, and not written (${ran.status} ${ran.text.slice(-20)}: ${JSON.stringify(ran.steps)} ${ran.detail ?? ""})`);
  // back on the whiteboard, it says a proposal waits; 對話紀錄 leads to it
  await openSpace(h, page, S);
  await visible(page.locator(".ai-toast.ai-waits").getByText("AI 提議了 1 處修改，還沒有改這個白板"));
  await page.locator(".ai-toast.ai-waits").getByRole("button", { name: "對話紀錄" }).click();
  await stepSaid((await lastMessage(page)), "✓ 提議在白板加 1 樣");
  await applyProposal(page);
  await eventually(async () => (await live(h, S)).some((e) => e.text === "走開之後加的"), true, "written once applied");

  // 11. a phone: the same ✨ (the ＋ menu has no AI of its own)
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  const P = await createSpace(h, "手機");
  await openSpace(h, phone, P);
  await phone.getByRole("button", { name: "新增卡片" }).click();
  await visible(phone.getByRole("menuitem").first());
  equal(await phone.getByRole("menuitem", { name: "AI" }).count(), 0, "no AI in the ＋ menu");
  await phone.keyboard.press("Escape");
  await openAi(phone);
  await visible(aiDialog(phone).box);
  await say(phone, script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "手機上加的" }] } }));
  await applyProposal(phone, true);
  await visible(phone.locator(".card", { hasText: "手機上加的" }));
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/agent-canvas-phone.png` });

  // 13. a picture by Cloudflare's Stable Diffusion XL (2026-11-30): put on the whiteboard, kept as the site's own picture
  const sdxl = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, sdxl, { claude: FAKE_CLAUDE_KEY, cloudflare: FAKE_CLOUDFLARE_KEY });
  await h.api("/api/settings/image", { method: "PUT", body: JSON.stringify({ model: "@cf/stabilityai/stable-diffusion-xl-base-1.0" }) });
  const D = await createSpace(h, "Cloudflare 的圖");
  await openSpace(h, sdxl, D);
  await openAi(sdxl);
  const runsBefore = h.cloudflare.runs.length;
  await aiDialog(sdxl).say(script(
    { name: "generate_image", input: { prompt: "直式的藍色山" } },
    { name: "add_to_space", input: { items: [{ type: "image", image: "$1.fileId", x: 0, y: 0 }] } },
  ));
  await visible(panel(sdxl).locator(".ask-message"));
  await eventually(async () => (await (await h.api(`/api/spaces/${D}/ai/threads`)).json()).threads.length, 1, "the message sent");
  await ranOut(h, D);
  await applyProposal(sdxl);
  equal(h.cloudflare.runs.length, runsBefore + 1, "Cloudflare drew it once");
  equal(h.cloudflare.runs.at(-1)!.model, "@cf/stabilityai/stable-diffusion-xl-base-1.0", "with Stable Diffusion XL");
  await eventually(async () => (await live(h, D)).some((e) => e.kind === "image"), true, "the picture on the whiteboard");
  const picture = (await live(h, D)).find((e) => e.kind === "image");
  const sdxlFile = (picture!.data as { fileId?: string }).fileId!;
  const kept = await h.api(`/api/files/${sdxlFile}/display`);
  equal(kept.status, 200, "the site keeps the picture");
  const { width, height } = await sharp(Buffer.from(await kept.arrayBuffer())).metadata();
  equal(height! > width!, true, "the tall picture SDXL drew");
  await visible(sdxl.locator(".excalidraw"));
  if (SHOTS) await sdxl.screenshot({ path: `${SHOTS}/agent-canvas-cloudflare.png` });
  await sdxl.context().close();

  // 14. the cases of a proposal every board draws and writes its own way (listed, applied and undone; the rest, the
  //     same on every board, in agent-mindmap; a free board's review bar and preview in step 15)
  const B = await createSpace(h, "提議的白板");
  await putElements(h, B, [card("sticky", "原本的卡片", { x: 0, y: 0 })]);
  // (each new card near the one there: the canvas draws a card only in view)
  const SPOTS = [{ x: 260, y: 0 }, { x: -260, y: 0 }, { x: 0, y: -260 }, { x: 0, y: 260 }];
  let at = 0;
  await boardProposalCases(h, {
    id: B, page,
    open: (p) => openSpace(h, p, B),
    openAi,
    add: (words) => script({ name: "add_to_space", input: { items: [{ type: "sticky", text: words, ...SPOTS[at++ % SPOTS.length]! }] } }),
    addPlaces: 1,
    change: (target, words) => script({ name: "update_elements", input: { changes: [{ id: target.id, version: target.version, text: words }] } }),
    target: (elements) => elements.find((e) => e.text === "原本的卡片" || e.text.includes("我先改的"))!,
    reworded: (target, words) => ({ id: target.id, kind: target.kind, text: words, data: target.data }),
    shown: cardBox,
    previewed: true,
  });

  await previewCases(h, page);
}

async function previewCases(h: Harness, page: Page) {
  // 15. a free board's proposal is drawn in a preview over the board (Task 5): the board as proposed, each change
  //     marked, stepped through, some left out (Task 6); the board underneath is as it was until it is applied
  const V = await createSpace(h, "預覽的白板");
  await putElements(h, V, [card("sticky", "留著的卡片", { x: 0, y: 0 }), card("sticky", "要改的卡片", { x: 260, y: 0 }), card("sticky", "要刪的卡片", { x: 0, y: 260 })]);
  const found = async (words: string) => (await live(h, V)).find((e) => e.text.includes(words))!;
  const preview = page.getByRole("region", { name: "AI 提議後的白板（預覽）" });
  const bar = reviewBar(page);
  const stepAt = bar.locator(".diagram-review-at");
  const proposeThree = async (added: string, changed: string) => {
    const [target, doomed] = [await found("要改的卡片"), await found("要刪的卡片")];
    await say(page, script(
      { name: "add_to_space", input: { items: [{ type: "sticky", text: added, x: 260, y: 260 }] } },
      { name: "update_elements", input: { changes: [{ id: target.id, version: target.version, text: changed }] } },
      { name: "delete_elements", input: { ids: [doomed.id] } },
    ));
    await visible(bar.getByText("AI 提議了 3 處修改"));
  };
  await openSpace(h, page, V);
  const versions = async () => (await live(h, V)).map((e) => `${e.id}:${e.version}`).sort().join(" ");
  const asWas = await versions();

  // P1. the preview draws the board as proposed: what is added and changed as it would be, what is deleted still there
  //     (a card of the board is selected, the keyboard in the board, when it opens by itself)
  const kept = (await cardBox(page, "留著的卡片").boundingBox())!;
  await page.mouse.click(kept.x + kept.width / 2, kept.y + kept.height / 2);
  await proposeThree("預覽加的卡片", "預覽改的卡片");
  await visible(preview);
  await visible(preview.locator(".card", { hasText: "預覽加的卡片" }));
  await visible(preview.locator(".card", { hasText: "預覽改的卡片" }));
  await visible(preview.locator(".card", { hasText: "要刪的卡片" }));
  await visible(preview.locator(".card", { hasText: "留著的卡片" }));
  await visible(stepAt.getByText("第 1／3 處："));
  // (the board's own canvas and its tools are out of sight and reach under it)
  equal(await page.getByRole("button", { name: "便利貼" }).isVisible(), false, "no tools while it is looked at");
  equal(await page.locator(".canvas-page > .excalidraw").isVisible(), false, "the board itself is under the preview");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/canvas-preview.png` });

  // P2. ↓ and ↑ step through the changes; a marked card pressed is the one looked at
  await bar.getByRole("button", { name: "下一處" }).click();
  await visible(stepAt.getByText("第 2／3 處："));
  await visible(stepAt.getByText("預覽改的卡片"));
  await bar.getByRole("button", { name: "下一處" }).click();
  await visible(stepAt.getByText("要刪的卡片"));
  await visible(stepAt.getByText("刪除"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/canvas-preview-removed.png` });
  await bar.getByRole("button", { name: "上一處" }).click();
  await visible(stepAt.getByText("第 2／3 處："));
  // (the canvas takes the press, as on the board: where the card is drawn)
  await page.waitForTimeout(700);
  const added = (await preview.locator(".card", { hasText: "預覽加的卡片" }).boundingBox())!;
  await page.mouse.click(added.x + added.width / 2, added.y + 20);
  await visible(stepAt.getByText("第 1／3 處："));

  // P3. looking at it writes nothing: moving about in the preview, typing at it, copying and pasting
  await preview.locator("canvas.interactive").hover({ position: { x: 40, y: 300 } });
  await page.mouse.wheel(0, 120);
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  // (nor does the board underneath take the keyboard: its own buttons are not reached, what is selected on it stays)
  for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
  equal(await page.evaluate(() => !!document.activeElement?.closest(".canvas-page > .excalidraw, .canvas-head")), false, "Tab never lands in the board underneath");
  await page.mouse.dblclick(300, 500);
  equal(await page.locator(".card-editor").count(), 0, "a double click in the preview edits no card of the board");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(2500);
  equal(await versions(), asWas, "nothing saved while it is looked at");

  // P4. 稍後再看 (Esc too) leaves the board as it is; 看差異 on the panel's card looks at it again
  await bar.getByRole("button", { name: "稍後再看" }).click();
  await gone(preview);
  await visible(cardBox(page, "要改的卡片"));
  equal(await cardBox(page, "預覽加的卡片").count(), 0, "the board is as it was");
  await visible(page.getByRole("button", { name: "便利貼" }));
  // (看差異 on the dialog's card: it makes way)
  await (await proposalCard(page)).getByRole("button", { name: "看差異" }).click();
  await visible(preview.locator(".card", { hasText: "預覽加的卡片" }));
  await bar.getByText("AI 提議了 3 處修改").click();
  await page.keyboard.press("Escape");
  await gone(preview);

  // P5. with the dialog shut the board says a proposal waits, with 看差異; 全部拒絕 writes nothing
  await page.locator(".ai-toast.ai-waits").getByRole("button", { name: "看差異" }).click();
  await visible(preview);
  await bar.getByRole("button", { name: "全部拒絕" }).click();
  await gone(preview);
  equal(await versions(), asWas, "nothing written by 全部拒絕");
  equal(await cardBox(page, "預覽加的卡片").count(), 0, "nor shown");

  // P6. 全部套用: one write, the board itself shows it; 復原這次 takes it back
  await proposeThree("套用加的卡片", "改好的卡片");
  await bar.getByRole("button", { name: "全部套用" }).click();
  await gone(preview);
  await visible((await lastMessage(page)).getByText("已套用 3 處修改"));
  await eventually(async () => (await live(h, V)).map((e) => e.text).sort(), ["套用加的卡片", "改好的卡片", "留著的卡片"].sort(), "written as proposed");
  await visible(cardBox(page, "套用加的卡片"));
  await visible(cardBox(page, "改好的卡片"));
  await gone(cardBox(page, "要刪的卡片"));
  equal(await stale(page).count(), 0, "its own write is not someone else's change");
  await (await lastMessage(page)).getByRole("button", { name: "復原這次" }).click();
  await eventually(async () => (await live(h, V)).map((e) => e.text).sort(), ["要改的卡片", "要刪的卡片", "留著的卡片"].sort(), "taken back");
  await visible(cardBox(page, "要刪的卡片"));

  // P7. the owner changed what it proposes to change while it is looked at: 全部套用 writes nothing and says so
  await proposeThree("來不及加的卡片", "AI 想改的卡片");
  const target = await found("要改的卡片");
  const res = await h.api(`/api/spaces/${V}/elements`, {
    method: "PUT", body: JSON.stringify({ upserts: [{ id: target.id, kind: target.kind, text: "要改的卡片（我先改了）", data: target.data }], deletes: [], base: { [target.id]: target.version } }),
  });
  equal(res.status, 200, "the owner's change is saved");
  await bar.getByRole("button", { name: "全部套用" }).click();
  await visible(page.getByText("這個白板之後被改過了，這份提議沒有套用。"));
  await gone(preview);
  equal((await live(h, V)).some((e) => e.text.includes("來不及加的卡片")), false, "nothing of it written");
  // the owner's change above is someone else's to this page: its next look (every 10 seconds) says so, rightly. Opened
  // again, the page has it, so P9's check that its own write is not taken for someone else's does not race that look
  await page.reload();

  // P9. one change left out takes what cannot be without it along (the arrow to a card not added after all); it can be
  //     taken back; 套用其餘 writes the rest as one write, said on the card, and 復原這次 takes it back (Task 6)
  const from = await found("留著的卡片");
  await say(page, script({ name: "add_to_space", input: { items: [
    { type: "sticky", ref: "a", text: "逐個拒絕的卡片", x: 560, y: 0 }, { type: "arrow", from: from.id, to: "a" }, { type: "sticky", text: "逐個留下的卡片", x: 560, y: 260 },
  ] } }));
  await visible(bar.getByText("AI 提議了 3 處修改"));
  const count = (await live(h, V)).length;
  for (let i = 0; i < 3 && !(await stepAt.getByText("逐個拒絕的卡片").count()); i++) await bar.getByRole("button", { name: "下一處" }).click();
  await visible(stepAt.getByText("逐個拒絕的卡片"));
  await bar.getByRole("button", { name: "拒絕這一處" }).click();
  await visible(stepAt.getByText("（已拒絕）"));
  await visible(bar.getByRole("button", { name: "套用其餘 1 處" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/canvas-preview-declined.png` });
  await bar.getByRole("button", { name: "改回要套用" }).click();
  await visible(bar.getByRole("button", { name: "全部套用" }));
  await bar.getByRole("button", { name: "拒絕這一處" }).click();
  await bar.getByRole("button", { name: "套用其餘 1 處" }).click();
  await gone(preview);
  await visible((await lastMessage(page)).getByText("已套用 1 處修改，拒絕 2 處"));
  await eventually(async () => {
    const now = await live(h, V);
    return [now.length, now.some((e) => e.text === "逐個留下的卡片"), now.some((e) => e.text === "逐個拒絕的卡片"), now.some((e) => (e.data as { type?: string }).type === "arrow")];
  }, [count + 1, true, false, false], "only what was not left out is written");
  await visible(cardBox(page, "逐個留下的卡片"));
  equal(await cardBox(page, "逐個拒絕的卡片").count(), 0, "what was left out is not on the board");
  equal(await stale(page).count(), 0, "its own write is not someone else's change");
  await (await lastMessage(page)).getByRole("button", { name: "復原這次" }).click();
  await eventually(async () => (await live(h, V)).length, count, "taken back");

  // P8. a phone: the preview and its bar fit the screen
  const size = page.viewportSize()!;
  await openSpace(h, page, V);
  await page.setViewportSize({ width: 390, height: 780 });
  const doomed = await found("要刪的卡片");
  await say(page, script({ name: "delete_elements", input: { ids: [doomed.id] } }));
  await visible(bar.getByText("AI 提議了 1 處修改"));
  await visible(preview);
  const barBox = (await bar.boundingBox())!;
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/canvas-preview-phone.png` });
  equal(barBox.x >= 0 && barBox.x + barBox.width <= 390, true, `the bar fits a phone (${JSON.stringify(barBox)})`);
  await bar.getByRole("button", { name: "全部套用" }).click();
  await gone(preview);
  await eventually(async () => (await live(h, V)).some((e) => e.text.includes("要刪的卡片")), false, "applied from a phone");
  await page.setViewportSize(size);
}
