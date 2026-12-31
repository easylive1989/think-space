import { describe, it, expect } from "vitest";
import { importsOf, packageOf, show, sourceFiles, staticReach } from "../../scripts/arch/imports";

// What each page downloads (CLAUDE.md「最重要的品質要求」1, and the 打開…不下載… lines in the docs/adr/ records for 心智圖, 系統循環圖, 書庫,
// AI key). e2e `perf` measures the real chunks; this is the quick check on every `npm test`: following only static
// imports (not types, not import()) from an entry must not reach what that page is not supposed to download.

const SRC = "web/src/";
const files = sourceFiles("web/src");
const refs = files.flatMap(importsOf);

/** big packages, each only on the pages that need it */
const HEAVY = ["@excalidraw/excalidraw", "pdfjs-dist", "foliate-js", "highlight.js", "temml"];
const EDITORS = ["mindmap", "loopdiagram"];
const dirOf = (key: string) => (key.startsWith(SRC) ? key.slice(SRC.length).split("/")[0] : undefined);

/** what the entry loads with it that it must not: each as the chain of imports that brings it in */
function reached(entry: string, banned: { packages?: string[]; dirs?: string[]; files?: string[] }) {
  const reach = staticReach(SRC + entry);
  return [...reach.entries()]
    .filter(([key]) => banned.packages?.includes(key) || banned.dirs?.includes(dirOf(key) ?? "")
      || banned.files?.includes(key.slice(SRC.length)))
    .map(([, chain]) => chain.join(" → "));
}

describe("what each page downloads", () => {
  it("the shell (home, whiteboard list, visitor landing) brings no big package and no editor", () => {
    expect(reached("main.tsx", {
      packages: [...HEAVY, "@tiptap/core", "@tiptap/react"],
      files: ["pages/CanvasPage.tsx", "ai/ProposalCard.tsx", "settings/ai-key-vault.ts"],
      dirs: [...EDITORS, "ask"],
    })).toEqual([]);
  });

  it("the articles kept on the device are read without any editor: every device with the site keeps this code", () => {
    expect(reached("offline/OfflineReading.tsx", { packages: [...HEAVY, "@tiptap/core", "@tiptap/react", "marked"], dirs: [...EDITORS, "ask"], files: ["cards/markdown.ts"] })).toEqual([]);
  });

  it("問 AI is its own page: no whiteboard editor until a source is opened, and nothing else brings it", () => {
    expect(reached("ask/AskPage.tsx", { packages: HEAVY, dirs: EDITORS, files: ["pages/CanvasPage.tsx"] })).toEqual([]);
    for (const entry of ["pages/CanvasPage.tsx", "reader/ReaderPage.tsx", "books/BooksPage.tsx", "pages/SpaceRoute.tsx"]) {
      // (a proposal's card is 問 AI's: docs/superpowers/specs/2026-12-16-one-ai-entry-design.md)
      expect(reached(entry, { dirs: ["ask"], files: ["ai/ProposalCard.tsx"] })).toEqual([]);
    }
  });

  for (const editor of [
    "mindmap/MindMapPage.tsx", "loopdiagram/LoopDiagramPage.tsx",
  ]) {
    it(`${editor} brings neither Excalidraw nor another kind of board`, () => {
      const own = editor.split("/")[0]!;
      expect(reached(editor, { packages: HEAVY, dirs: EDITORS.filter((d) => d !== own), files: ["pages/CanvasPage.tsx"] })).toEqual([]);
    });
  }

  it("opening a board, in a page or the reading panel, picks the editor lazily", () => {
    for (const entry of ["pages/SpaceRoute.tsx", "space-panel/PanelSlot.tsx"]) {
      expect(reached(entry, { packages: HEAVY, dirs: EDITORS, files: ["pages/CanvasPage.tsx"] })).toEqual([]);
    }
  });

  it("the free whiteboard brings none of the other boards' editors", () => {
    expect(reached("pages/CanvasPage.tsx", { packages: ["pdfjs-dist", "foliate-js", "highlight.js", "temml"], dirs: EDITORS })).toEqual([]);
  });

  it("reading an article and the bookshelf bring no whiteboard, no e-book reader, no code colors and no formulas", () => {
    for (const entry of ["reader/ReaderPage.tsx", "books/BooksPage.tsx"]) {
      expect(reached(entry, { packages: HEAVY, dirs: EDITORS, files: ["pages/CanvasPage.tsx"] })).toEqual([]);
    }
  });
});

describe("the lazy modules", () => {
  // each is loaded with import() where it is needed; a static import anywhere would put it in that page's chunk
  const LAZY_ONLY = [
    // the articles kept on this device: only once the server cannot be reached
    "offline/OfflineReading.tsx",
    "ask/AskPage.tsx",
    "settings/ai-key-vault.ts",
    "pages/CanvasPage.tsx",
    "mindmap/MindMapPage.tsx",
    "loopdiagram/LoopDiagramPage.tsx",
    "reader/code-highlight.ts",
    // 文章的版本歷史: only when it is opened
    "reader/ArticleHistory.tsx",
    // formulas (文章裡的數學公式): only for an article that has one (cards/math-loader.ts)
    "cards/math-render.ts",
    // the list of keys (全站快捷鍵): only once ? is pressed
    "shell/ShortcutHelp.tsx",
  ];
  it("are only ever imported with import() (or for their types)", () => {
    const broken = refs.filter((r) => r.kind === "static" && LAZY_ONLY.includes(r.target?.slice(SRC.length) ?? ""));
    expect(broken.map(show)).toEqual([]);
  });

  it("each big package is imported (not just its types) only in its own place", () => {
    const home: Record<string, (file: string, spec: string) => boolean> = {
      "@excalidraw/excalidraw": (f) => f === "pages/CanvasPage.tsx" || f.startsWith("canvas/"),
      // the reader's stylesheet is only CSS
      "pdfjs-dist": (f, spec) => f === "books/pdfjs.ts" || f === "books/pdf-viewer.ts" || (f.startsWith("books/") && spec.endsWith(".css")),
      "foliate-js": (f) => f.startsWith("books/"),
      "highlight.js": (f) => f === "reader/code-highlight.ts",
      temml: (f) => f === "cards/math-render.ts",
    };
    const broken = refs.filter((r) => r.kind !== "type" && home[packageOf(r.spec)] && !home[packageOf(r.spec)]!(r.file.slice(SRC.length), r.spec));
    expect(broken.map(show)).toEqual([]);
  });

  it("diagram/ is shared by the board editors and imports none of them", () => {
    const broken = refs.filter((r) => dirOf(r.file) === "diagram" && EDITORS.includes(dirOf(r.target ?? "") ?? ""));
    expect(broken.map(show)).toEqual([]);
  });
});
