import { describe, it, expect } from "vitest";
import { renderMarkdown } from "../src/cards/markdown";
import { highlightCode } from "../src/reader/code-highlight";

const PYTHON = "class Replenish:\n    async def run(self, stock):\n        return \"done\"  # 好了\n";
const textOf = (html: string) => {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.textContent;
};

describe("code blocks colored by language", () => {
  it("colors a block by the language its fence names", () => {
    const html = renderMarkdown("```python\n" + PYTHON + "```", undefined, highlightCode);
    expect(html).toContain('<code class="hljs language-python">');
    expect(html).toContain('<span class="hljs-keyword">class</span>');
    expect(html).toContain('<span class="hljs-string">"done"</span>');
    expect(html).toContain('<span class="hljs-comment"># 好了</span>');
  });

  it("colors each language by its own words", () => {
    const ts = renderMarkdown("```ts\nconst a: number = 1;\n```", undefined, highlightCode);
    expect(ts).toContain('<code class="hljs language-ts">');
    expect(ts).toContain('<span class="hljs-keyword">const</span>');
    expect(ts).toContain('<span class="hljs-built_in">number</span>');
    const sh = renderMarkdown("```bash\necho hi # say\n```", undefined, highlightCode);
    expect(sh).toContain('<span class="hljs-built_in">echo</span>');
  });

  it("keeps every character of the code, so highlights in the article stay where they were", () => {
    const md = "```python\n" + PYTHON + "```";
    expect(textOf(renderMarkdown(md, undefined, highlightCode))).toBe(textOf(renderMarkdown(md)));
  });

  it("escapes the code: markup in it is shown, not run", () => {
    const html = renderMarkdown("```html\n<img src=x onerror=alert(1)>\n```", undefined, highlightCode);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;");
  });

  it("guesses a block with no language when it clearly is code, and leaves prose plain", () => {
    expect(renderMarkdown("```\n" + PYTHON + "```", undefined, highlightCode)).toContain("hljs-keyword");
    expect(renderMarkdown("```\n今天去了市場，買了一些菜。\n```", undefined, highlightCode))
      .toBe(renderMarkdown("```\n今天去了市場，買了一些菜。\n```"));
  });

  it("leaves a language it does not know plain", () => {
    const md = "```notalanguage\nfoo bar\n```";
    expect(renderMarkdown(md, undefined, highlightCode)).toBe(renderMarkdown(md));
  });

  it("is plain without the highlighter (cards on the canvas)", () => {
    expect(renderMarkdown("```python\nx = 1\n```")).not.toContain("hljs");
  });
});
