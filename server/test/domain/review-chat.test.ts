import { describe, expect, it } from "vitest";
import { emptyActivity } from "../../src/domain/day-activity";
import { activityCounts, answerOffer, canReview, inviteDays, knownMentions, offerTodos, reviewChatName, reviewNoteTitle, stillAsked, type ReviewChat } from "../../src/domain/review-chat";

const at = (iso: string) => Date.parse(iso);

describe("which day the owner is asked to review", () => {
  it("is yesterday from 5:00 on, or the day before it: two days at most", () => {
    expect(inviteDays(at("2026-12-23T05:00:00+08:00"))).toEqual(["2026-12-22", "2026-12-21"]);
    expect(inviteDays(at("2026-12-24T04:59:00+08:00"))).toEqual(["2026-12-22", "2026-12-21"]);
    expect(inviteDays(at("2026-12-24T05:00:00+08:00"))).toEqual(["2026-12-23", "2026-12-22"]);
  });

  it("asks again while a review was only started, never once it is done or turned down", () => {
    expect([undefined, { state: "started" as const }, { state: "done" as const }, { state: "dismissed" as const }].map(stillAsked)).toEqual([true, true, false, false]);
  });
});

describe("whether a day can be gone over", () => {
  const now = at("2026-12-23T09:00:00+08:00");
  it("is once it is over and had something", () => {
    expect(canReview("2026-12-22", now, undefined, () => true)).toBe(true);
    expect(canReview("2026-12-22", now, undefined, () => false)).toBe(false);
    expect(canReview("2026-12-23", now, undefined, () => true)).toBe(false);
  });

  it("stays so for a conversation begun, though what the day had is forgotten", () => {
    expect(canReview("2026-10-01", now, { state: "done" }, () => false)).toBe(true);
    expect(canReview("2026-10-01", now, { state: "dismissed" }, () => false)).toBe(false);
  });
});

describe("a review conversation", () => {
  it("is named by its day", () => {
    expect(reviewChatName("2026-12-22")).toBe("12/22 的回顧");
    expect(reviewChatName("2027-01-05")).toBe("1/5 的回顧");
  });

  it("has its note titled by its day, numbered beside another of that day", () => {
    expect(reviewNoteTitle("2026-12-29")).toBe("12/29 回顧");
    expect(reviewNoteTitle("2027-01-05")).toBe("1/5 回顧");
    expect(reviewNoteTitle("2026-12-29", "12/29 回顧")).toBe("12/29 回顧（2）");
    expect(reviewNoteTitle("2026-12-29", "12/29 回顧（2）")).toBe("12/29 回顧（3）");
    expect(reviewNoteTitle("2026-12-29", "我改的標題（9）")).toBe("12/29 回顧（2）");
  });

  it("counts what the day had", () => {
    const a = { ...emptyActivity("2026-12-22"), highlights: [{ id: "h", quote: "q", label: "l" }, { id: "h2", quote: "q", label: "l" }] };
    expect(activityCounts(a)).toEqual({ articles: 0, books: 0, spaces: 0, highlights: 2, notes: 0 });
  });

  it("keeps the mentions of what is there, and writes the rest as their words", () => {
    const ok = new Set(["a1"]);
    expect(knownMentions("讀了 [[a1|甲]] 和 [[zz|乙]]。", (ids) => new Set(ids.filter((i) => ok.has(i))))).toBe("讀了 [[a1|甲]] 和 乙。");
  });
});

describe("the todos a review offers", () => {
  const chat: ReviewChat = { state: "done", noteId: "n" };
  const offered = (texts: string[], open: string[] = [], on: ReviewChat = chat) => offerTodos(on, "o1", texts.map((text) => ({ text })), open);

  it("offers what is not on the list yet, each once, and keeps the rest of the conversation", () => {
    const { chat: next, leftOut } = offered(["畫一張圖", " 畫一張圖。", "Read  it", "關掉通知"], ["read it!"]);
    expect(next).toEqual({ ...chat, offer: { id: "o1", items: [{ text: "畫一張圖" }, { text: "關掉通知" }] } });
    expect(leftOut).toEqual(["畫一張圖。", "Read it"]);
  });

  it("offers nothing new when all of it is on the list: an offer waiting stays", () => {
    const waiting = offered(["畫一張圖"]).chat;
    expect(offered(["關掉通知"], ["關掉通知"], waiting).chat).toEqual(waiting);
  });

  it("keeps what waits for an answer, with what is new after it, six at most", () => {
    const waiting = offered(["一", "二", "三"]).chat;
    const more = offerTodos(waiting, "o2", [{ text: "二" }, { text: "四" }], []);
    expect(more.chat.offer).toEqual({ id: "o2", items: ["一", "二", "三", "四"].map((text) => ({ text })) });
    expect(more.leftOut).toEqual(["二"]);
    const full = offerTodos(more.chat, "o3", [{ text: "五" }, { text: "六" }, { text: "七" }], []);
    expect(full.chat.offer!.items).toHaveLength(6);
    expect(full.leftOut).toEqual(["七"]);
  });

  it("tells apart what only a mark tells apart", () => {
    expect(offered(["學 C#", "跑 1.5 公里"], ["學 C", "跑 15 公里"]).leftOut).toEqual([]);
  });

  it("gives what was chosen, as it was reworded, with where it came from", () => {
    const { chat: on } = offerTodos(chat, "o1", [{ text: "畫一張圖", sourceId: "a" }, { text: "關掉通知" }, { text: "找人聊" }], []);
    const { chat: after, todos } = answerOffer(on, "o1", [{ n: 0, text: "畫兩張圖" }, { n: 2, text: "找人聊" }]);
    expect(todos).toEqual([{ text: "畫兩張圖", sourceId: "a" }, { text: "找人聊" }]);
    expect(after.offer).toMatchObject({ id: "o1", added: 2 });
    // none of them is offered again that day: not the one left out, not the one reworded
    expect(offerTodos(after, "o2", [{ text: "關掉通知" }, { text: "畫一張圖" }], []).chat).toEqual(after);
    expect(offerTodos(after, "o2", [{ text: "另一件" }], []).chat.offer).toEqual({ id: "o2", items: [{ text: "另一件" }] });
  });

  it("is answered once, and only as it is now", () => {
    const { chat: on } = offered(["畫一張圖"]);
    const { chat: after, todos } = answerOffer(on, "o1", []);
    expect([after.offer?.added, todos]).toEqual([0, []]);
    expect(() => answerOffer(after, "o1", [])).toThrow("offer_gone");
    expect(() => answerOffer(on, "old", [])).toThrow("offer_gone");
    expect(() => answerOffer(chat, "o1", [])).toThrow("offer_gone");
    expect(() => answerOffer(on, "o1", [{ n: 1, text: "x" }])).toThrow("invalid_choice");
  });
});
