import { describe, it, expect } from "vitest";
import ts from "typescript";
import { lineOf, sourceFiles, sourceOf } from "../../scripts/arch/imports";

// The rules in .claude/skills/think-space-ui/SKILL.md and CLAUDE.md that the CSS test (design-tokens.test.ts) cannot
// see, because they are in the TSX: inline styles, raw HTML, eval, and the names of icon buttons.

const tsx = sourceFiles("web/src").filter((f) => f.endsWith(".tsx"));

/** every node of the files for which `pick` gives a name, as `file:line name` */
function find(files: string[], pick: (node: ts.Node, sf: ts.SourceFile) => string | undefined): string[] {
  const out: string[] = [];
  for (const file of files) {
    const sf = sourceOf(file);
    const visit = (node: ts.Node) => {
      const hit = pick(node, sf);
      if (hit !== undefined) out.push(`${file}:${lineOf(sf, node)} ${hit}`.trimEnd());
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

const attrName = (a: ts.JsxAttributeLike, sf: ts.SourceFile) => (ts.isJsxAttribute(a) ? a.name.getText(sf) : "{...}");
const tagOf = (node: ts.Node, sf: ts.SourceFile) =>
  ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;

describe("the TSX follows the UI rules", () => {
  it("inline styles set no font, and no color or size written as a literal: those come from styles.css and its tokens", () => {
    // file → the literals it may write
    const EXCEPTIONS: Record<string, string[]> = {
      // the 電子書主題 sample buttons are drawn in the book page's own colors (books/epub-look.ts), not the site's
      "web/src/pages/SettingsPage.tsx": ["color: #1f1f1f"],
    };
    const LITERAL = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\d(px|rem|em)\b/i;
    const broken = find(tsx, (node, sf) => {
      if (!ts.isJsxAttribute(node) || node.name.getText(sf) !== "style") return undefined;
      const init = node.initializer;
      const obj = init && ts.isJsxExpression(init) && init.expression && ts.isObjectLiteralExpression(init.expression) ? init.expression : undefined;
      if (!obj) return undefined;
      const bad: string[] = [];
      for (const prop of obj.properties) {
        const name = prop.name?.getText(sf) ?? "";
        // the article and AI chat size samples on the settings page show a size the reader picks: a computed value
        if (/^font(Family|Weight)$/.test(name)) bad.push(name);
        if (name === "fontSize" && ts.isPropertyAssignment(prop) && (ts.isStringLiteralLike(prop.initializer) || ts.isNumericLiteral(prop.initializer))) bad.push(name);
        const literals: string[] = [];
        const collect = (n: ts.Node) => { if (ts.isStringLiteralLike(n) && LITERAL.test(n.text)) literals.push(n.text); ts.forEachChild(n, collect); };
        if (ts.isPropertyAssignment(prop)) collect(prop.initializer);
        if (literals.length) bad.push(`${name}: ${literals.join(", ")}`);
      }
      return bad.length ? bad.join("; ") : undefined;
    }).filter((hit) => !(EXCEPTIONS[hit.split(":")[0]!] ?? []).includes(hit.slice(hit.indexOf(" ") + 1)));
    expect(broken, "字級、字型、顏色、大小用 styles.css 的 class 與 token（.claude/skills/think-space-ui/SKILL.md）").toEqual([]);
  });

  it("raw HTML goes into the page only where it was sanitized or escaped first", () => {
    // file → where its HTML is cleaned
    const SANITIZED: Record<string, string> = {
      "web/src/ask/AskPage.tsx": "renderMarkdown (cards/markdown.ts, DOMPurify)",
      "web/src/reader/ArticleView.tsx": "renderMarkdown (cards/markdown.ts, DOMPurify)",
      "web/src/offline/OfflineArticle.tsx": "what ArticleView drew (renderMarkdown, DOMPurify), as this device kept it (offline/use-keep-offline.ts)",
      "web/src/cards/CardView.tsx": "renderSticky / renderQuoteCard (cards/markdown.ts: the text escaped, mentions and colors built)",
      "web/src/cards/CardsPage.tsx": "renderSticky / renderQuoteCard (cards/markdown.ts: the text escaped, mentions and colors built)",
      "web/src/reader/MathPop.tsx": "mathInnerHtml (cards/math-node.ts: the source escaped, Temml's MathML through DOMPurify in cards/math-render.ts)",
      "web/src/ai/ProposalReview.tsx": "renderMarkdown (cards/markdown.ts: DOMPurify)",
      "web/src/reader/ArticleHistory.tsx": "renderMarkdown (cards/markdown.ts: DOMPurify)",
      "web/src/diagram/NodeWords.tsx": "textWithMentions (cards/mention-html.ts: the text escaped, mentions built)",
    };
    const broken = find(tsx, (node, sf) =>
      ts.isJsxAttribute(node) && node.name.getText(sf) === "dangerouslySetInnerHTML" ? "" : undefined)
      .filter((hit) => !SANITIZED[hit.split(":")[0]!]);
    expect(broken, "放進頁面的 HTML 一定先經過 DOMPurify 或跳脫；新的地方要加進上面的清單並寫明在哪裡處理").toEqual([]);
  });

  it("no eval and no new Function (the site's CSP allows neither: shared/src/csp.ts)", () => {
    const files = [...sourceFiles("web/src"), ...sourceFiles("shared/src")];
    const broken = find(files, (node, sf) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "eval") return "eval";
      if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isIdentifier(node.expression) && node.expression.text === "Function") return "Function";
      return undefined;
    });
    expect(broken).toEqual([]);
  });

  it("a button with only an icon in it has a name (aria-label)", () => {
    const broken = find(tsx, (node, sf) => {
      if (!ts.isJsxElement(node) || node.openingElement.tagName.getText(sf) !== "button") return undefined;
      const attrs = node.openingElement.attributes.properties.map((a) => attrName(a, sf));
      if (attrs.some((a) => a === "{...}" || a === "aria-label" || a === "aria-labelledby")) return undefined;
      const kids = node.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
      const onlyIcons = kids.length > 0 && kids.every((c) => {
        const tag = tagOf(c, sf);
        return !!tag && (ts.isJsxSelfClosingElement(c) || tag.tagName.getText(sf) === "svg");
      });
      const marked = attrs.includes("className") && /icon-only/.test(node.openingElement.attributes.getText(sf));
      return onlyIcons || marked ? "<button> without aria-label" : undefined;
    });
    expect(broken, "只有 icon 的按鈕要有 aria-label（.claude/skills/think-space-ui/SKILL.md「Icon 按鈕」）").toEqual([]);
  });
});
