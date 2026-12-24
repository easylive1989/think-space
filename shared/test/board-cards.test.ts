import { describe, it, expect } from "vitest";
import { boardCardContent, BOARD_CARD_SIZE, boardSpaceOf, buildBoardCard, canShare } from "../src/elements";
import { WRITABLE_ELEMENT_KINDS } from "../src/model";
import { elementLabel } from "../src/links";

const data = (el: { data: unknown }) => el.data as Record<string, any>;

describe("board cards (白板卡)", () => {
  it("are a card the canvas draws itself, pointing at a space by its id only", () => {
    const card = buildBoardCard({ spaceId: "s9", x: 10, y: 20, index: "a0" });
    expect(card.kind).toBe("board");
    expect(card.text).toBe("[[s9|]]");
    expect(data(card)).toMatchObject({
      id: card.id, type: "embeddable", x: 10, y: 20, width: BOARD_CARD_SIZE.width, height: BOARD_CARD_SIZE.height,
      link: `thinkspace://card/${card.id}`, customData: { kind: "board", space: "s9" }, index: "a0", frameId: null,
    });
    expect(boardSpaceOf(card.data)).toBe("s9");
  });

  it("are written by the canvas, the CLI and the API, and never shared", () => {
    expect(WRITABLE_ELEMENT_KINDS).toContain("board");
    expect(canShare("board")).toBe(false);
  });

  it("show a mention of their space with no name: the name is looked up as it is drawn", () => {
    expect(boardCardContent("abc_-1")).toEqual({ text: "[[abc_-1|]]", customData: { kind: "board", space: "abc_-1" } });
  });

  it("read no space from anything else", () => {
    for (const d of [null, {}, { customData: {} }, { customData: { space: 3 } }, { customData: { space: "bad id!" } }, { customData: { space: "" } }])
      expect(boardSpaceOf(d)).toBeUndefined();
  });

  it("are named 白板卡 where they are listed (a space's 被提到)", () => {
    expect(elementLabel({ kind: "board", text: "[[s9|]]" })).toBe("白板卡");
  });
});
