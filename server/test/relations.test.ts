import { describe, it, expect, beforeEach } from "vitest";
import type Database from "better-sqlite3";
import { buildEmbed, type ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { createServices } from "../src/services";
import type { Services } from "../src/services";
import { createRelationsReader, type RelationsReader } from "../src/infrastructure/sqlite/relations";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });
const arrow = (id: string, from: string, to: string): ElementInput => ({
  id, kind: "shape", text: "", data: { type: "arrow", startBinding: { elementId: from }, endBinding: { elementId: to } },
});

let db: Database.Database; let services: Services; let r: RelationsReader;
beforeEach(() => {
  const ids = ["pub", "hid", "s3"];
  db = openDb(":memory:");
  services = createServices(db, { now: () => 1000, newId: () => ids.shift()! });
  services.spaces.create("公開書"); services.spaces.create("隱藏書");
  services.canvas.save("pub", {
    upserts: [sticky("p1", "公開卡\n看 [[h1|秘密卡]] 與 [[p2|第二張]]"), sticky("p2", "第二張"), arrow("ar", "p1", "p2"), sticky("gone", "舊的")],
    deletes: [],
  });
  services.canvas.save("pub", { upserts: [], deletes: ["gone"] });
  services.canvas.save("hid", { upserts: [sticky("h1", "秘密卡")], deletes: [] });
  r = createRelationsReader(db);
});

describe("relations reader", () => {
  it("hides a private mention inside a table without breaking the table", () => {
    const redacted = r.redactForViewer("| 卡 |\n| --- |\n| [[h1\\|秘密卡]] [[p2\\|第二張]] |", "visitor");
    expect(redacted).toBe("| 卡 |\n| --- |\n| [[h1\\|]] [[p2\\|]] |");
  });

  it("summarizes for the owner and hides every target from visitors", () => {
    expect(r.lookup(["h1", "p2", "gone", "nope"], "owner")).toEqual([
      { status: "ok", id: "h1", spaceId: "hid", spaceName: "隱藏書", kind: "sticky", label: "秘密卡" },
      { status: "ok", id: "p2", spaceId: "pub", spaceName: "公開書", kind: "sticky", label: "第二張" },
      { status: "deleted", id: "gone" }, { status: "deleted", id: "nope" }]);
    expect(r.lookup(["h1", "gone", "p2"], "visitor")).toEqual([
      { status: "private", id: "h1" }, { status: "private", id: "gone" }, { status: "private", id: "p2" }]);
  });

  it("labels colored cards without the color markers", () => {
    services.canvas.save("pub", { upserts: [sticky("c1", "{{red|股票市場}}表現")], deletes: [] });
    expect(r.lookup(["c1"], "owner")[0]).toMatchObject({ label: "股票市場表現" });
  });

  it("lists the three kinds of relations", () => {
    const rel = r.relations("p1", "owner")!;
    expect(rel.element).toMatchObject({ status: "ok", id: "p1", label: "公開卡" });
    expect(rel.mentions.map((s) => s.id)).toEqual(["h1", "p2"]);
    expect(rel.mentionedBy).toEqual([]);
    expect(rel.arrows.map((s) => s.id)).toEqual(["p2"]);
    const rel2 = r.relations("p2", "owner")!;
    expect(rel2.mentionedBy.map((s) => s.id)).toEqual(["p1"]);
    expect(rel2.arrows.map((s) => s.id)).toEqual(["p1"]);
  });

  it("never tells visitors anything", () => {
    expect(r.relations("p1", "visitor")).toBeUndefined();
    expect(r.relations("h1", "visitor")).toBeUndefined();
    expect(r.relations("gone", "owner")).toBeUndefined();
  });

  it("builds labels from mention names", () => {
    services.canvas.save("pub", { upserts: [sticky("p3", "前言 [[h1|秘密卡]] 後記")], deletes: [] });
    expect(r.lookup(["p3"], "owner")[0]).toMatchObject({ label: "前言 秘密卡 後記" });
  });

  it("redacts labels of mentions the viewer may not see", () => {
    expect(r.redactForViewer("看 [[h1|秘密卡]] 和 [[p2|第二張]] 與 [[gone|舊]]", "visitor"))
      .toBe("看 [[h1|]] 和 [[p2|]] 與 [[gone|]]");
    expect(r.redactForViewer("看 [[h1|秘密卡]]", "owner")).toBe("看 [[h1|秘密卡]]");
  });

  it("finds mention targets across spaces, current space first, without shapes", () => {
    expect(r.searchTargets("卡", { spaceId: "hid", limit: 10 }).map((s) => s.id)).toEqual(["h1", "p1"]);
    expect(r.searchTargets("100%", { limit: 10 })).toEqual([]);
    expect(r.searchTargets("", { limit: 2 })).toHaveLength(2);
  });

  it("does not offer native Excalidraw frames, named or not, nor textless elements", () => {
    services.canvas.save("pub", { upserts: [{ id: "f1", kind: "frame", text: "", data: { type: "frame" } },
      { id: "f2", kind: "frame", text: "第二張框", data: { type: "frame" } },
      { id: "i1", kind: "image", text: "  ", data: { type: "image" } }], deletes: [] });
    const ids = r.searchTargets("", { limit: 50 }).map((s) => s.id);
    expect(ids).not.toContain("f1");
    expect(ids).not.toContain("i1");
    expect(ids).toContain("p2");
    expect(r.searchTargets("第二張框", { limit: 50 })).toEqual([]);
  });

  it("does not offer embeds, which are not cards (2026-12-10), yet a mention of one written before still reads", () => {
    const embed = buildEmbed({ url: "https://example.org/deep-work", title: "深度工作的影片", x: 0, y: 0, index: "a5" });
    services.canvas.save("pub", { upserts: [{ ...embed, id: "em", data: { ...(embed.data as object), id: "em" } }], deletes: [] });
    expect(r.searchTargets("深度工作", { limit: 50 })).toEqual([]);
    expect(r.searchTargets("", { limit: 50 }).map((s) => s.id)).not.toContain("em");
    expect(r.lookup(["em"], "owner")[0]).toMatchObject({ status: "ok", kind: "embed", spaceId: "pub" });
  });

  it("treats elements in a deleted space as deleted", () => {
    services.spaces.delete("hid");
    expect(r.lookup(["h1"], "owner")).toEqual([{ status: "deleted", id: "h1" }]);
  });

  it("brings back a target restored after deletion", () => {
    services.canvas.save("pub", { upserts: [], deletes: ["p2"] });
    expect(r.lookup(["p2"], "owner")[0]!.status).toBe("deleted");
    services.canvas.save("pub", { upserts: [sticky("p2", "第二張")], deletes: [] });
    expect(r.lookup(["p2"], "owner")[0]!.status).toBe("ok");
  });
});

describe("mentions of whole spaces", () => {
  beforeEach(() => {
    services.canvas.save("pub", { upserts: [sticky("ps", "讀完 [[hid|隱藏書]] 再讀 [[pub|公開書]]")], deletes: [] });
    services.canvas.save("hid", { upserts: [sticky("hs", "秘密筆記 [[pub|公開書]]")], deletes: [] });
  });

  it("summarizes a space as a target", () => {
    expect(r.lookup(["hid", "pub"], "owner")).toEqual([
      { status: "ok", id: "hid", spaceId: "hid", spaceName: "隱藏書", kind: "space", label: "隱藏書" },
      { status: "ok", id: "pub", spaceId: "pub", spaceName: "公開書", kind: "space", label: "公開書" }]);
    expect(r.lookup(["hid", "pub"], "visitor")).toEqual([{ status: "private", id: "hid" }, { status: "private", id: "pub" }]);
  });

  it("shows the space's current name and treats a deleted space as deleted", () => {
    services.spaces.update("pub", { name: "新書名" });
    expect(r.lookup(["pub"], "owner")[0]).toMatchObject({ label: "新書名", spaceName: "新書名" });
    services.spaces.delete("hid");
    expect(r.lookup(["hid"], "owner")).toEqual([{ status: "deleted", id: "hid" }]);
    expect(r.lookup(["hid"], "visitor")).toEqual([{ status: "private", id: "hid" }]);
  });

  it("redacts mentions of spaces for visitors", () => {
    expect(r.redactForViewer("讀完 [[hid|隱藏書]] 再讀 [[pub|公開書]]", "visitor")).toBe("讀完 [[hid|]] 再讀 [[pub|]]");
  });

  it("offers spaces by name before elements, the current space last", () => {
    services.spaces.create("公開書續集");
    const ids = r.searchTargets("公開書", { spaceId: "pub", limit: 10 }).map((s) => s.id);
    expect(ids.slice(0, 2)).toEqual(["s3", "pub"]);
    expect(r.searchTargets("書", { limit: 1 }).map((s) => s.kind)).toEqual(["space"]);
  });

  it("does not offer spaces for an empty query or deleted spaces", () => {
    expect(r.searchTargets("", { limit: 50 }).some((s) => s.kind === "space")).toBe(false);
    services.spaces.delete("hid");
    expect(r.searchTargets("隱藏", { limit: 10 }).some((s) => s.id === "hid")).toBe(false);
  });

  it("lists cards that mention a space, to the owner only", () => {
    expect(r.mentionedBy("pub", "owner")!.map((s) => s.id)).toEqual(["hs", "ps"]);
    expect(r.mentionedBy("pub", "visitor")).toBeUndefined();
  });

  it("answers no backlinks for spaces the viewer may not see", () => {
    expect(r.mentionedBy("hid", "visitor")).toBeUndefined();
    expect(r.mentionedBy("nope", "owner")).toBeUndefined();
    expect(r.mentionedBy("hid", "owner")!.map((s) => s.id)).toEqual(["ps"]);
    services.canvas.save("pub", { upserts: [], deletes: ["ps"] });
    expect(r.mentionedBy("hid", "owner")).toEqual([]);
  });

  it("drops mentions from cards whose space was deleted", () => {
    services.spaces.delete("hid");
    expect(r.mentionedBy("pub", "owner")!.map((s) => s.id)).toEqual(["ps"]);
  });

  it("has no element relations for a space id", () => {
    expect(r.relations("pub", "owner")).toBeUndefined();
  });
});
