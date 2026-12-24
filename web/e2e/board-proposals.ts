import type { Locator, Page } from "playwright-core";
import type { ElementInput, ElementRecord } from "@think/shared";
import { equal, eventually, gone, visible } from "./assert";
import { aiDialog } from "./ai-dialog";
import { getElements } from "./fixtures";
import type { Harness } from "./harness";

/**
 * AI on a board proposes first (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 3), from 問 AI's one
 * dialog (2026-12-16-one-ai-entry-design.md): what the five boards' scenarios share. A message that ends with a proposal
 * closes the dialog and the board shows it; the dialog's card of a proposal, 套用, and the cases every board goes through.
 */

/** the conversation's last message, the dialog opened to it */
export async function lastMessage(page: Page) {
  const ai = aiDialog(page);
  await ai.open();
  return ai.messages.last();
}
/** the card of the proposal that waits, the dialog opened to it */
export async function proposalCard(page: Page) {
  const ai = aiDialog(page);
  await ai.open();
  return ai.proposal;
}
/** a step of what a message did is listed (the steps are folded under their summary) */
export const stepSaid = (at: Locator, text: string, timeout = 10_000) =>
  at.locator(".ask-steps li", { hasText: text }).first().waitFor({ state: "attached", timeout });
/** sends a message and waits for it to end (with a proposal, the dialog has closed and the board shows it) */
export async function say(page: Page, words: string) {
  const ai = aiDialog(page);
  await ai.open();
  const before = await ai.messages.count();
  await ai.say(words);
  await ai.ended(before + 1);
}

/** 套用 on the proposal that waits, in the dialog: written, and said so */
export async function applyProposal(page: Page, tap = false) {
  const ai = aiDialog(page);
  await ai.ended();
  const apply = (await proposalCard(page)).getByRole("button", { name: "套用", exact: true });
  await visible(apply);
  await eventually(() => apply.isEnabled(), true, "套用 can be pressed once the message ended", 20_000);
  if (tap) await apply.tap(); else await apply.click();
  await visible((await lastMessage(page)).getByText(/已套用 \d+ 處修改/));
}

export interface BoardProposalCases {
  /** a board of its own for these cases, holding `target` */
  id: string;
  /** a page of the owner's, with an AI key */
  page: Page;
  /** goes to the board (the panel is shut) */
  open(page: Page): Promise<void>;
  openAi(page: Page): Promise<void>;
  /** a message that adds one thing with these words, as so many places */
  add(words: string): string;
  addPlaces: number;
  /** a message that changes the target's words (read on the server just before) */
  change(target: ElementRecord, words: string): string;
  /** the element the owner and the agent both change */
  target(elements: ElementRecord[]): ElementRecord;
  /** the target with other words, as the owner would save it */
  reworded(target: ElementRecord, words: string): ElementInput;
  /** where the board shows something with these words */
  shown(page: Page, words: string): Locator;
  /**
   * a diagram, which draws a proposal on itself (Task 4): a message that adds `a`, something that cannot be without it
   * (a child, or a link from it to the target) and `b` on its own
   */
  trio?(target: ElementRecord, a: string, b: string): string;
  /** a free board, which draws a proposal in a preview over itself (Task 5) */
  previewed?: boolean;
  /**
   * which cases run besides those each kind of board draws and writes its own way (B1, B2 and, on a diagram, R1):
   * `goOn` adds B4 (the next message goes on with the proposal that waits, replayed by that kind's save rules); `all`
   * adds every case (B3–B6, R2–R7), whose code all the boards share (once is enough: 2026-12-11 e2e cleanup)
   */
  more?: "goOn" | "all";
}

/** the bar over a diagram whose proposal is looked at on it */
export const reviewBar = (page: Page) => page.getByRole("region", { name: "AI 的提議" });

export async function boardProposalCases(h: Harness, o: BoardProposalCases) {
  const { page, id } = o;
  const live = async () => (await getElements(h, id)).filter((e) => !(e.data as { isDeleted?: boolean }).isDeleted);
  const has = async (words: string) => (await live()).some((e) => e.text.includes(words));
  const ownerSays = async (words: string) => {
    const target = o.target(await live());
    const res = await h.api(`/api/spaces/${id}/elements`, {
      method: "PUT", body: JSON.stringify({ upserts: [o.reworded(target, words)], deletes: [], base: { [target.id]: target.version } }),
    });
    equal([res.status, (await res.json()).conflicts], [200, []], "the owner's change is saved");
  };
  const ai = aiDialog(page);
  const card = () => proposalCard(page);
  const last = () => lastMessage(page);
  await o.open(page);
  await o.openAi(page);

  // B1. a message proposes: the dialog makes way, and the board draws it as proposed, marked, with a bar to decide on
  //     it; the dialog's card says how many places and lists them; the board and the server are as they were
  const before = (await live()).length;
  await say(page, o.add("提議加的"));
  await ai.closed();
  await visible(reviewBar(page).getByText(`AI 提議了 ${o.addPlaces} 處修改`));
  await visible(o.shown(page, "提議加的"));
  equal([(await live()).length, await has("提議加的")], [before, false], "nothing written before 套用");
  await visible((await card()).getByText(`提議了 ${o.addPlaces} 處修改，還沒有改`));
  const list = ai.proposal.getByRole("list", { name: "提議的內容" });
  await visible(list.locator("li.is-added", { hasText: "提議加的" }));
  await visible(list.getByText("新增").first());
  equal(await (await last()).getByRole("button", { name: "復原這次" }).count(), 0, "nothing to undo before 套用");

  const all = o.more === "all";
  // the words of what waits to be applied, and in how many places
  let waiting = ["提議加的"];
  let places = o.addPlaces;

  // B3. 拒絕: nothing is written
  if (all) {
    await (await card()).getByRole("button", { name: "拒絕", exact: true }).click();
    await visible((await last()).getByText("已拒絕，沒有改"));
    equal([(await live()).length, await has("提議加的")], [before, false], "nothing written by 拒絕");
    await say(page, o.add("第一次加的"));
    await visible((await card()).getByText(`提議了 ${o.addPlaces} 處修改，還沒有改`));
    waiting = ["第一次加的"];
  }

  // B4. the next message goes on with the proposal that waits: one card, on the newest message, of both
  if (o.more) {
    await say(page, o.add("第二次加的"));
    waiting = [...waiting, "第二次加的"];
    places += o.addPlaces;
    await visible((await card()).getByText(`提議了 ${places} 處修改，還沒有改`));
    equal(await ai.proposal.getByRole("button", { name: "套用", exact: true }).count(), 1, "one proposal waits");
    for (const words of waiting) await visible(list.locator("li.is-added", { hasText: words }));
    equal(await has(waiting[0]!), false, "still nothing written");
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/board-proposal-${id}.png` });
  }

  // B6. with the dialog shut the board says a proposal waits; it is there after a reload, and leads to the card
  await ai.close();
  if (all) {
    const waits = page.locator(".ai-toast.ai-waits");
    equal(await waits.count(), 0, "the bar says it while the proposal is looked at");
    await reviewBar(page).getByRole("button", { name: "稍後再看" }).click();
    await gone(reviewBar(page));
    await gone(o.shown(page, waiting[0]!));
    await visible(waits.getByText(`AI 提議了 ${places} 處修改，還沒有改這個白板`));
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/board-proposal-waits-${id}.png` });
    await o.open(page);
    await visible(waits.getByText(`AI 提議了 ${places} 處修改，還沒有改這個白板`));
    equal(await reviewBar(page).count(), 0, "not looked at by itself after a reload");
    await waits.getByRole("button", { name: "對話紀錄" }).click();
    await visible(ai.dialog);
    await visible(ai.proposal.getByText(`提議了 ${places} 處修改，還沒有改`));
    equal(await waits.count(), 0, "said in the dialog now");
  } else {
    // (B6 left the bar; here it is left by itself)
    await reviewBar(page).getByRole("button", { name: "稍後再看" }).click();
    await gone(reviewBar(page));
  }

  // B2. 套用: one write of all of it, on the board by itself; 復原這次 takes all of it back
  await applyProposal(page);
  await visible((await last()).getByText(`已套用 ${places} 處修改`));
  await eventually(async () => Promise.all(waiting.map(has)), waiting.map(() => true), "written on the server");
  for (const words of waiting) await visible(o.shown(page, words));
  await (await last()).getByRole("button", { name: "復原這次" }).click();
  await visible((await last()).getByText("已復原"));
  await eventually(async () => [(await live()).length, await has(waiting[0]!)], [before, false], "taken back on the server");
  await gone(o.shown(page, waiting[0]!));

  // B5. the owner changed what it proposes to change: not applied, the owner's words stay, and what AI wrote can be copied
  if (all) {
    await say(page, o.change(o.target(await live()), "AI 想改的"));
    await visible((await card()).getByText("提議了 1 處修改，還沒有改"));
    await visible(list.locator("li.is-changed", { hasText: "AI 想改的" }));
    await ownerSays("我先改的");
    await ai.proposal.getByRole("button", { name: "套用", exact: true }).click();
    await visible((await last()).getByText("這裡之後被改過了，這份提議沒有套用。"));
    await visible((await last()).getByRole("button", { name: "複製 AI 寫的內容" }));
    equal([await has("我先改的"), await has("AI 想改的")], [true, false], "the owner's words stay");

    //     …and one that does not touch what the owner changed applies all the same
    await say(page, o.add("旁邊加的"));
    await visible((await card()).getByText(`提議了 ${o.addPlaces} 處修改，還沒有改`));
    await ownerSays("我先改的第二次");
    await applyProposal(page);
    await eventually(async () => [await has("旁邊加的"), await has("我先改的第二次")], [true, true], "applied beside the owner's change");
    await visible(o.shown(page, "旁邊加的"));
  }
  await ai.close();

  if (o.trio) await diagramReviewCases(h, o as BoardProposalCases & { trio: NonNullable<BoardProposalCases["trio"]> }, { live, has, ownerSays }, all);
}

/**
 * A proposal looked at on the diagram itself (Task 4): drawn as proposed with each change marked, stepped through, some
 * of it left out (with what cannot be without it), the rest applied as one write.
 */
async function diagramReviewCases(
  h: Harness, o: BoardProposalCases & { trio(target: ElementRecord, a: string, b: string): string },
  did: { live(): Promise<ElementRecord[]>; has(words: string): Promise<boolean>; ownerSays(words: string): Promise<void> },
  all: boolean,
) {
  const { page } = o;
  const bar = reviewBar(page);
  const at = bar.locator(".diagram-review-at");
  const marked = (words: string) => o.shown(page, words).first().evaluate((el) => getComputedStyle(el).outlineStyle);
  const count = (await did.live()).length;

  // R1. the diagram is drawn as proposed: what is added is there and marked, with a sign; nothing is written, nothing edited
  await say(page, o.trio(o.target(await did.live()), "審查甲", "審查乙"));
  await visible(bar.getByText("AI 提議了 3 處修改"));
  await visible(o.shown(page, "審查甲"));
  await visible(o.shown(page, "審查乙"));
  await eventually(() => marked("審查甲"), "solid", "what is added is marked");
  equal(await o.shown(page, "審查甲").first().evaluate((el) => getComputedStyle(el, "::before").content), '"+"', "…with a sign, not the colour alone");
  equal([(await did.live()).length, await did.has("審查甲")], [count, false], "nothing written while it is looked at");
  equal(await page.getByRole("toolbar").count(), 0, "no tools while it is looked at");
  await visible(at.getByText("第 1／3 處："));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/board-review-${o.id}.png` });

  if (!all) {
    // (R2–R7 are the bar's and the server's, the same on every diagram)
    await bar.getByRole("button", { name: "全部拒絕" }).click();
    await gone(bar);
    return;
  }

  // R2. ↓ and ↑ step through the changes; a marked node pressed is the one looked at
  await bar.getByRole("button", { name: "下一處" }).click();
  await visible(at.getByText("第 2／3 處："));
  await bar.getByRole("button", { name: "上一處" }).click();
  await visible(at.getByText("第 1／3 處："));
  await o.shown(page, "審查乙").first().click();
  await visible(at.getByText("審查乙"));

  // R3. one left out takes what cannot be without it along; it can be taken back
  await o.shown(page, "審查甲").first().click();
  await visible(at.getByText("審查甲"));
  await bar.getByRole("button", { name: "拒絕這一處" }).click();
  await visible(at.getByText("（已拒絕）"));
  await visible(bar.getByRole("button", { name: "套用其餘 1 處" }));
  await bar.getByRole("button", { name: "改回要套用" }).click();
  await visible(bar.getByRole("button", { name: "全部套用" }));
  await bar.getByRole("button", { name: "拒絕這一處" }).click();
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/board-review-declined-${o.id}.png` });

  // R4. 套用其餘: one write of what is left, said on the card; 復原這次 takes it back
  await bar.getByRole("button", { name: "套用其餘 1 處" }).click();
  await gone(bar);
  await visible((await lastMessage(page)).getByText("已套用 1 處修改，拒絕 2 處"));
  await eventually(async () => [await did.has("審查乙"), await did.has("審查甲"), (await did.live()).length], [true, false, count + 1], "only what was not left out is written");
  await visible(o.shown(page, "審查乙"));
  await gone(o.shown(page, "審查甲"));
  await (await lastMessage(page)).getByRole("button", { name: "復原這次" }).click();
  await visible((await lastMessage(page)).getByText("已復原"));
  await eventually(() => did.has("審查乙"), false, "taken back");
  await aiDialog(page).close();

  // R5. 稍後再看 leaves it waiting; 看差異 on the card looks at it again; 全部拒絕 writes nothing
  await say(page, o.trio(o.target(await did.live()), "審查丙", "審查丁"));
  await visible(bar.getByText("AI 提議了 3 處修改"));
  await bar.getByRole("button", { name: "稍後再看" }).click();
  await gone(bar);
  await gone(o.shown(page, "審查丙"));
  // (看差異 makes way for the board's bar)
  await (await proposalCard(page)).getByRole("button", { name: "看差異" }).click();
  await aiDialog(page).closed();
  await visible(o.shown(page, "審查丙"));
  await bar.getByRole("button", { name: "全部拒絕" }).click();
  await gone(bar);
  await visible((await lastMessage(page)).getByText("已拒絕，沒有改"));
  await aiDialog(page).close();
  equal([(await did.live()).length, await did.has("審查丙")], [count, false], "nothing written by 全部拒絕");

  // R6. the owner changed what it proposes to change: 全部套用 writes nothing and says so
  await say(page, o.change(o.target(await did.live()), "審查時 AI 想改的"));
  await visible(bar.getByText("AI 提議了 1 處修改"));
  await visible(at.getByText("修改"));
  await did.ownerSays("審查時我先改的");
  await bar.getByRole("button", { name: "全部套用" }).click();
  await visible(page.getByText("這個白板之後被改過了，這份提議沒有套用。"));
  await gone(bar);
  equal([await did.has("審查時我先改的"), await did.has("審查時 AI 想改的")], [true, false], "the owner's words stay");

  // R7. a phone: the bar fits the screen, and its buttons are big enough to press
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 780 });
  await say(page, o.trio(o.target(await did.live()), "手機審查甲", "手機審查乙")).catch(() => {});
  await visible(bar.getByText("AI 提議了 3 處修改"));
  const box2 = (await bar.boundingBox())!;
  equal(box2.x >= 0 && box2.x + box2.width <= 390, true, "the bar fits a phone");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/board-review-phone-${o.id}.png` });
  await bar.getByRole("button", { name: "全部套用" }).click();
  await gone(bar);
  await eventually(async () => [await did.has("手機審查甲"), await did.has("手機審查乙")], [true, true], "applied from a phone's width");
  await page.setViewportSize(size);
}
