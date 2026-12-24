import { describe, it, expect, beforeEach } from "vitest";
import type { ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { createServices, type Services } from "../src/services";
import { createRelationsReader, type RelationsReader } from "../src/infrastructure/sqlite/relations";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });

let services: Services; let r: RelationsReader;
beforeEach(() => {
  const ids = ["pub", "hid", "fold", "sub", "art", "art2"];
  const db = openDb(":memory:");
  services = createServices(db, { now: () => 1000, newId: () => ids.shift()! });
  services.spaces.create("公開書"); services.spaces.create("隱藏書");
  services.reading.createFolder("讀書");
  services.reading.createFolder("心理學", "fold");
  services.reading.createArticle({ title: "快思慢想筆記", body: "提到 [[pub|公開書]] 與 [[p1|公開卡]]", folderId: "sub" });
  services.reading.createArticle({ title: "另一篇", body: "引用 [[art|快思慢想筆記]]" });
  services.canvas.save("pub", { upserts: [sticky("p1", "公開卡 看 [[art|快思慢想筆記]]")], deletes: [] });
  r = createRelationsReader(db);
});

const articleSummary = { status: "ok", id: "art", kind: "article", label: "快思慢想筆記", folderPath: "讀書 / 心理學" };

describe("relations with articles", () => {
  it("summarizes an article for the owner only; to visitors it is just private", () => {
    expect(r.lookup(["art", "art2"], "owner")).toEqual([
      articleSummary, { status: "ok", id: "art2", kind: "article", label: "另一篇", folderPath: "" }]);
    expect(r.lookup(["art", "nope"], "visitor")).toEqual([{ status: "private", id: "art" }, { status: "private", id: "nope" }]);
  });

  it("treats a deleted article as deleted", () => {
    services.reading.deleteArticle("art");
    expect(r.lookup(["art"], "owner")).toEqual([{ status: "deleted", id: "art" }]);
  });

  it("redacts article mentions for visitors", () => {
    expect(r.redactForViewer("看 [[art|快思慢想筆記]]", "visitor")).toBe("看 [[art|]]");
    expect(r.redactForViewer("看 [[art|快思慢想筆記]]", "owner")).toBe("看 [[art|快思慢想筆記]]");
  });

  it("counts articles among what mentions a card or a space", () => {
    expect(r.relations("p1", "owner")!.mentionedBy).toEqual([articleSummary]);
    expect(r.relations("p1", "visitor")).toBeUndefined();
    expect(r.mentionedBy("pub", "owner")).toEqual([articleSummary]);
    // and drops them once the article is deleted
    services.reading.deleteArticle("art");
    expect(r.mentionedBy("pub", "owner")).toEqual([]);
  });

  it("gives an article's own links and backlinks", () => {
    expect(r.articleRelations("art")).toEqual({
      article: articleSummary,
      mentions: [
        { status: "ok", id: "pub", spaceId: "pub", spaceName: "公開書", kind: "space", label: "公開書" },
        { status: "ok", id: "p1", spaceId: "pub", spaceName: "公開書", kind: "sticky", label: "公開卡 看 快思慢想筆記" },
      ],
      mentionedBy: [
        { status: "ok", id: "art2", kind: "article", label: "另一篇", folderPath: "" },
        { status: "ok", id: "p1", spaceId: "pub", spaceName: "公開書", kind: "sticky", label: "公開卡 看 快思慢想筆記" },
      ],
    });
    expect(r.articleRelations("nope")).toBeUndefined();
  });

  it("has no element relations for an article id", () => {
    expect(r.relations("art", "owner")).toBeUndefined();
  });

  it("offers articles as mention targets by title, after spaces and before cards", () => {
    services.canvas.save("pub", { upserts: [sticky("p9", "快思慢想的卡")], deletes: [] });
    expect(r.searchTargets("快思慢想", { limit: 10 }).map((t) => t.id)).toEqual(["art", "p1", "p9"]);
    // like spaces, articles are offered only once something is typed
    expect(r.searchTargets("", { limit: 10 }).map((t) => t.id)).not.toContain("art");
  });
});
