import { describe, it, expect } from "vitest";
import { createLibraryAdapter, libraryReturnUrl } from "../src/canvas/library";

const item = (id: string) => ({ id, status: "published" as const, created: 1, elements: [] });

/** a server keeping one library, refusing a save on another version */
function fakeServer() {
  const state = { items: [] as unknown[], version: 0, saves: [] as { items: unknown[]; base: number }[] };
  return {
    state,
    getLibrary: async () => ({ items: state.items, version: state.version }),
    saveLibrary: async (items: unknown[], base: number) => {
      state.saves.push({ items, base });
      if (base !== state.version) throw Object.assign(new Error("conflict"), { code: "conflict" });
      state.items = items;
      state.version++;
      return { items, version: state.version };
    },
  };
}

describe("library adapter", () => {
  it("loads the server's library and saves on the version it read", async () => {
    const server = fakeServer();
    server.state.items = [item("a")];
    server.state.version = 4;
    const adapter = createLibraryAdapter(server);
    expect(await adapter.load({ source: "load" })).toEqual({ libraryItems: [item("a")] });
    await adapter.save({ libraryItems: [item("a"), item("b")] });
    expect(server.state.saves).toEqual([{ items: [item("a"), item("b")], base: 4 }]);
    // and on the one that save made
    await adapter.save({ libraryItems: [item("b")] });
    expect(server.state.saves[1]!.base).toBe(5);
  });

  it("leaves out an item with a frame that loads a web page by itself, read or saved", async () => {
    const live = { ...item("live"), elements: [{ id: "e", type: "rectangle" }, { id: "f", type: "iframe", customData: { generationData: { status: "done", html: "<p>x</p>" } } }] };
    const drawn = { ...item("drawn"), elements: [{ id: "e", type: "rectangle" }, { id: "t", type: "text" }] };
    const server = fakeServer();
    server.state.items = [live, drawn];
    const adapter = createLibraryAdapter(server);
    expect(await adapter.load({ source: "load" })).toEqual({ libraryItems: [drawn] });
    await adapter.save({ libraryItems: [drawn, live] as never });
    expect(server.state.saves).toEqual([{ items: [drawn], base: 0 }]);
  });

  it("fails a save that another device got in before, and reads it again before the next", async () => {
    const server = fakeServer();
    const adapter = createLibraryAdapter(server);
    await adapter.load({ source: "load" });
    server.state.version = 2;
    await expect(adapter.save({ libraryItems: [item("a")] })).rejects.toThrow("conflict");
    await adapter.load({ source: "save" });
    await adapter.save({ libraryItems: [item("a")] });
    expect(server.state.version).toBe(3);
  });

  it("brings libraries.excalidraw.com back to the space itself, from a panel too", () => {
    expect(libraryReturnUrl("https://think.example", "s 1")).toBe("https://think.example/s/s%201");
  });
});
