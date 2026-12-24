import { describe, it, expect, afterEach } from "vitest";
import {
  G_WAIT_MS, gotoTargets, keyOf, nextStep, pageKeys, readSingleKeys, saveSingleKeys, singleKeysOn, typingIn, useShortcuts,
} from "../src/shell/shortcuts";

const key = (k: string, more: Partial<KeyboardEvent> = {}) => ({
  key: k, code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0, repeat: false, ...more,
});

describe("which key a press is", () => {
  it("is the letter typed, in lower case", () => {
    expect(keyOf(key("g", { code: "KeyG" }))).toBe("g");
    expect(keyOf(key("/", { code: "Slash" }))).toBe("/");
    expect(keyOf(key("[", { code: "BracketLeft" }))).toBe("[");
    // Dvorak: the letter, not where it sits
    expect(keyOf(key("d", { code: "KeyE" }))).toBe("d");
  });

  it("? is Shift and /; Shift with a letter is no shortcut", () => {
    expect(keyOf(key("?", { code: "Slash", shiftKey: true }))).toBe("?");
    expect(keyOf(key("G", { code: "KeyG", shiftKey: true }))).toBeNull();
  });

  it("a layout that types no Latin letters (注音) is read from the key's place", () => {
    expect(keyOf(key("ㄕ", { code: "KeyG" }))).toBe("g");
    expect(keyOf(key("？", { code: "Slash", shiftKey: true }))).toBe("?");
    expect(keyOf(key("ㄥ", { code: "Slash" }))).toBe("/");
    expect(keyOf(key("Unidentified", { code: "KeyS" }))).toBe("s");
  });

  it("nothing with ⌘, Ctrl or Alt, while composing, held down, or a key that types nothing", () => {
    expect(keyOf(key("k", { code: "KeyK", metaKey: true }))).toBeNull();
    expect(keyOf(key("k", { code: "KeyK", ctrlKey: true }))).toBeNull();
    expect(keyOf(key("k", { code: "KeyK", altKey: true }))).toBeNull();
    expect(keyOf(key("g", { code: "KeyG", isComposing: true }))).toBeNull();
    expect(keyOf(key("Process", { code: "KeyG", keyCode: 229 }))).toBeNull();
    expect(keyOf(key("g", { code: "KeyG", repeat: true }))).toBeNull();
    for (const k of ["Enter", "Escape", "ArrowDown", "Tab", " "]) expect(keyOf(key(k))).toBeNull();
  });
});

describe("where a press is typing", () => {
  const make = (html: string) => {
    document.body.innerHTML = html;
    return (sel: string) => document.querySelector(sel)!;
  };

  it("in a box, an editor, a select, a menu or a dialog", () => {
    const at = make(`
      <input id="i"><textarea id="ta"></textarea><select id="s"></select>
      <div contenteditable="true"><p id="ce">x</p></div>
      <div role="application"><div id="app" tabindex="0"></div></div>
      <div role="menu"><button id="menu">x</button></div>
      <div role="listbox"><div id="lb" role="option"></div></div>
      <dialog open><button id="dlg">x</button></dialog>
      <div class="space-panel-wrap"><button id="panel">x</button></div>`);
    for (const sel of ["#i", "#ta", "#s", "#ce", "#app", "#menu", "#lb", "#dlg", "#panel"]) expect(typingIn(at(sel)), sel).toBe(true);
  });

  it("not on the page, a button, a link or a check box", () => {
    const at = make(`<main><button id="b">x</button><a id="a" href="/x">x</a><input id="c" type="checkbox">
      <div contenteditable="false"><span id="ro">x</span></div></main>`);
    expect(typingIn(document.body)).toBe(false);
    for (const sel of ["#b", "#a", "#c", "#ro"]) expect(typingIn(at(sel)), sel).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
});

describe("pages where single keys are someone else's", () => {
  it("a board, an open book and a board in an article have none", () => {
    for (const p of ["/s/abc", "/books/b1", "/embed/abc"]) expect(singleKeysOn(p), p).toBe(false);
  });
  it("the other pages have them", () => {
    for (const p of ["/inbox", "/inbox/read/x", "/read", "/read/a1", "/books", "/books/listed/l1", "/spaces", "/cards", "/settings/reading", "/proposals"]) {
      expect(singleKeysOn(p), p).toBe(true);
    }
  });
});

describe("g, then where", () => {
  it("g waits for the second key a while", () => {
    expect(nextStep(null, "g", 1000)).toEqual({ kind: "start" });
    expect(nextStep(1000, "d", 1000 + G_WAIT_MS)).toEqual({ kind: "goto", key: "d" });
    expect(nextStep(1000, "d", 1001 + G_WAIT_MS)).toEqual({ kind: "key", key: "d" });
    expect(nextStep(null, "d", 5)).toEqual({ kind: "key", key: "d" });
  });

  it("goes to each area; the trial has no 提議", () => {
    const hrefs = (trial: boolean) => Object.fromEntries(gotoTargets(trial).map((g) => [g.key, g.href]));
    expect(hrefs(false)).toEqual({ i: "/inbox", d: "/read", b: "/books", w: "/spaces", c: "/cards", p: "/proposals", s: "/settings" });
    expect(hrefs(true).b).toBe("/books");
    expect(hrefs(true).p).toBeUndefined();
  });
});

describe("turning single keys off", () => {
  it("on unless this device said off", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } as Storage;
    expect(readSingleKeys(storage)).toBe(true);
    saveSingleKeys(storage, false);
    expect(readSingleKeys(storage)).toBe(false);
    saveSingleKeys(storage, true);
    expect(readSingleKeys(storage)).toBe(true);
    expect(readSingleKeys(null)).toBe(true);
  });
});

describe("a page's own keys", () => {
  afterEach(async () => { (await import("@testing-library/react")).cleanup(); });

  it("the page open last is the one answered, and its keys go when it does", async () => {
    const { renderHook } = await import("@testing-library/react");
    const ran: string[] = [];
    const a = renderHook(() => useShortcuts("help.inbox", [{ key: "s", label: "help.inboxSkip", run: () => ran.push("a") }]));
    const b = renderHook(() => useShortcuts("help.docs", [{ key: "s", label: "help.inboxSkip", run: () => ran.push("b") }]));
    expect(pageKeys()?.group).toBe("help.docs");
    pageKeys()!.keys.find((k) => k.key === "s")!.run();
    b.unmount();
    expect(pageKeys()?.group).toBe("help.inbox");
    pageKeys()!.keys[0]!.run();
    a.unmount();
    expect(pageKeys()).toBeNull();
    expect(ran).toEqual(["b", "a"]);
  });

  it("a page drawn inside another, whose keys are off meanwhile, leaves the keys to the one that offers some", async () => {
    const { renderHook } = await import("@testing-library/react");
    const inner = renderHook(() => useShortcuts("help.inbox", [{ key: "s", label: "help.inboxSkip", run: () => {} }]));
    const outer = renderHook(() => useShortcuts("help.docs", [{ key: "j", label: "help.inboxSkip", when: false, run: () => {} }]));
    expect(pageKeys()?.keys.map((k) => k.key)).toEqual(["s"]);
    outer.unmount();
    inner.unmount();
  });

  it("a key the page does not offer right now (when: false) is not there", async () => {
    const { renderHook } = await import("@testing-library/react");
    const h = renderHook(({ on }) => useShortcuts("help.inbox", [{ key: "t", label: "help.inboxSkip", when: on, run: () => {} }]), { initialProps: { on: false } });
    expect(pageKeys()?.keys).toEqual([]);
    h.rerender({ on: true });
    expect(pageKeys()?.keys.map((k) => k.key)).toEqual(["t"]);
    h.unmount();
  });
});
