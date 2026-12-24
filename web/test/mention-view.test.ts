import { describe, it, expect } from "vitest";
import type { ElementSummary } from "@think/shared";
import { summaryView } from "../src/cards/mention-view";

const view = (s: ElementSummary) => summaryView(new Map([[s.id, s]]), "here")(s.id, "舊名");

describe("summaryView", () => {
  it("reads a book, or a passage of one, by its name now", () => {
    expect(view({ status: "ok", id: "b1", bookId: "b1", kind: "book", label: "快思慢想", format: "pdf" }))
      .toEqual({ label: "快思慢想", className: "mention mention-book" });
    expect(view({ status: "ok", id: "p1", bookId: "b1", kind: "book", label: "快思慢想 p.12", format: "pdf" }))
      .toEqual({ label: "快思慢想 p.12", className: "mention mention-book" });
  });

  it("names the board a card in another one is on, and nothing for a card in no board", () => {
    const sticky = { status: "ok", id: "c1", spaceId: "s2", spaceName: "讀書會", kind: "sticky", label: "複利效應" } as const;
    expect(view(sticky)).toEqual({ label: "複利效應 · 讀書會", className: "mention other-space" });
    expect(view({ ...sticky, spaceId: "box", spaceName: "" })).toEqual({ label: "複利效應", className: "mention" });
  });

  it("marks deleted and private targets", () => {
    expect(view({ status: "deleted", id: "p1" }).className).toBe("mention mention-deleted");
    expect(view({ status: "private", id: "p1" }).className).toBe("mention mention-private");
  });
});
