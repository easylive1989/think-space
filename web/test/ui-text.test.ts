import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

// The site's own words live in src/i18n (docs/superpowers/specs/2026-11-27-i18n-design.md), not in the components:
// no Chinese in a string, a template or JSX text (comments are fine).
const SRC = resolve(import.meta.dirname, "../src");
// regex literals are not looked at: they match what people type (books/upload.ts), they are not shown
const CJK = /[\u{3400}-\u{9fff}\u{f900}-\u{faff}\u{3000}-\u{303f}\u{ff01}-\u{ff5e}\u{20000}-\u{3134f}]/u;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

/** the lines of a file with Chinese in its strings, templates or JSX text */
export function chineseLines(path: string, text: string): number[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = new Set<number>();
  const visit = (node: ts.Node) => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
        || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node))
      && CJK.test(node.text)
    ) lines.add(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    node.forEachChild(visit);
  };
  visit(source);
  return [...lines];
}

const all = files(SRC)
  .map((path) => relative(SRC, path).split("\\").join("/"))
  .filter((path) => !path.startsWith("i18n/"));
const withChinese = new Map(all.map((path) => [path, chineseLines(path, readFileSync(join(SRC, path), "utf8"))] as const)
  .filter(([, lines]) => lines.length > 0));

describe("the site's words are in src/i18n", () => {
  it("finds Chinese in strings, templates and JSX, not in comments", () => {
    const sample = [
      "// 註解",
      "/* 註解 */ const a = 'x';",
      "const b = \"字\";",
      "const c = `${a} 字`;",
      "const d = <p title=\"x\">字</p>;",
      "const e = <p>{`a${b}字${c}`}</p>;",
    ].join("\n");
    expect(chineseLines("x.tsx", sample)).toEqual([3, 4, 5, 6]);
  });

  it("no component has Chinese words", () => {
    const found = [...withChinese].map(([path, lines]) => `${path}:${lines.join(",")}`);
    expect(found, "put these words in src/i18n/zh-Hant.ts").toEqual([]);
  });
});
