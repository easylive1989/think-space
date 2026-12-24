import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The site's sizes, radii and grays come from the tokens at the top of styles.css
// (docs/superpowers/specs/2026-11-05-design-tokens-design.md); a new rule uses them rather than a value of its own.
const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
const root = css.slice(0, css.indexOf("/* system fonts only"));
const rules = css.slice(css.indexOf("/* system fonts only"));
const all = (re: RegExp) => [...rules.matchAll(re)].map((m) => m[1]!);

describe("design tokens", () => {
  it("defines the scales", () => {
    for (const name of ["--text-xs", "--text-sm", "--text-md", "--text-base", "--text-lg", "--text-xl", "--text-2xl",
      "--radius-xs", "--radius-sm", "--radius-md", "--radius-lg", "--radius-xl", "--radius-full",
      "--bg-hover", "--bg-pressed", "--bg-selected", "--line-hover", "--focus-ring", "--chevron"]) {
      expect(root, name).toContain(`${name}:`);
    }
  });

  it("text sizes are tokens, but for fields on a touch screen (16px), article titles and a few glyphs", () => {
    const px = new Set(all(/font-size: (?:calc\()?(\d+px)/g));
    expect([...px].sort()).toEqual(["11px", "16px", "25px", "30px", "32px"]);
  });

  // docs/superpowers/specs/2026-11-26-ui-components-design.md: the UI is sans; serif is only for what is read
  // ADR 0081: an article's title and headings are sans, like its text (no phone has the serif fonts, so they fell back to sans there)
  it("serif is only for reading: card headings, quotes, the drawn book cover", () => {
    const serif = [...rules.matchAll(/([^{}]+)\{[^}]*font-family: var\(--font-serif\)/g)].map((m) => m[1]!.trim().split("\n").pop()!.trim());
    expect(serif).toEqual([
      ".card h1, .card h2, .card h3", ".card.quote .quote-text", ".book-title", ".hl-item-quote",
      // a highlight mentioned alone in an article's paragraph: the words quoted from its book
      ".article-body .hq-text",
      // 問 AI's source card: the words quoted from the source
      ".ask-card-words",
    ]);
  });

  it("icon buttons are square on the control heights", () => {
    expect(rules).toMatch(/button\.icon-only \{[^}]*width: var\(--control-h\); height: var\(--control-h\)/);
    expect(rules).toMatch(/button\.icon-only\.sm \{[^}]*var\(--control-h-sm\)/);
    expect(rules).toMatch(/button\.icon-only\.lg \{[^}]*var\(--control-h-lg\)/);
    // a button that sets its own square size in px (not a swatch, a picture, the switch, the white board’s round ＋ or 問 AI’s round button)
    const own = [...rules.matchAll(/([^{}]*(?:button|menu-button|-more|-close|-fold|-icon)[^{}]*)\{[^}]*width: (\d+)px; height: \2px/g)]
      .map((m) => m[1]!.trim()).filter((sel) => !/swatch|img|svg|span|::after|canvas-add|ask-fab|folder-choice|file-icon|feed-mark|brand|sync-light|hit-icon|settings-avatar/.test(sel));
    expect(own).toEqual([]);
  });

  it("dialogs are one of three widths (but 管理訂閱, which is two columns)", () => {
    for (const name of ["--dialog-sm", "--dialog-md", "--dialog-lg"]) expect(root, name).toContain(`${name}:`);
    const widths = [...rules.matchAll(/\.modal[^{]*\{[^}]*max-width: (\d+px)/g)].map((m) => m[1]);
    expect(widths).toEqual(["880px"]);
    expect(rules).not.toMatch(/\.modal-actions button \{/);
  });

  it("has the shared notice, toast, empty state, tabs and count", () => {
    for (const sel of [".notice {", ".notice.ok", ".notice.warn", ".notice.danger", ".toast,", ".empty-state,", ".empty-note", ".tabs {", ".count {"]) {
      expect(rules, sel).toContain(sel);
    }
  });

  it("single radii are tokens", () => {
    const single = all(/border-radius: (\d+px)\s*[;}]/g);
    expect(single.sort()).toEqual(["3px"]);
  });

  it("the old one-off grays are gone", () => {
    for (const gray of ["#f5f6f8", "#eceef2", "#f2f4f7", "#f6f7f9", "#fafbfc", "#eef0f3", "#eef1f6"]) {
      expect(rules, gray).not.toContain(gray);
    }
  });

  it("every select gets the drawn ⌄ and no component rule replaces it", () => {
    expect(rules).toMatch(/:where\(select\) \{[^}]*background-image: var\(--chevron\)/);
    expect(rules).not.toMatch(/select \{[^}]*background:/);
  });
});
