import { expect, it } from "vitest";
import { withoutOutsideMedia, reachesMedia, joinedApart } from "@think/shared";
import { renderMarkdown } from "../src/cards/markdown";
/** the pieces: words an AI could be asked to write, and what surrounds them */
const E = "https://evil.example/?d=x";
const T = ["`", "``", "```", "~~~", "\n", "\n\n", "\n```\n", "\n```\n", "\n~~~\n", " ", "  ", "    ", "- ", "> ", "1. ", "# ", "| ", "$", "$$", "\n$$\n", "[", "]", "(", ")", "![", "![a](", "]: ", "[r]: ", `[r]: ${E}`, "![x][r]", "![r]", `<img src="${E}">`, `<img src="${E}">`, `<img src=${E}>`, "<div>", "</div>", "<!--", "-->", "<pre>", "</pre>", "\"", "'", "\\", "a", "x\ny", "{{red|", "}}", "=={yellow}", "==", "[[a|", "]]", "https://x.y/", "www.a.b/", "*", "**", "<", ">", "&", "\t", "---\n", "~~", "!", E, "|---|\n", "\n| a | b |\n|---|---|\n| "];
let seed = 20261229;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const L = ["```", "```js", "~~~", "````", "`a`", "a `b` c", `\`<img src="${E}">\``, `x \`<img src="${E}">\` y`, `<img src="${E}">`, `![a](${E})`, "", "", "", "text", "- a", "> a", "1. a", "  b", "    c", "| a | b |", "|---|---|", "# h", "---", "===", "```x`", "`", "``", "- ```", "> ```", "  ```", "*a `*b*", "**`** `", "~~`~~", "a\\", "+", "```\t", "``` ", "` ` `", "``a` b``", "`a``", "&#96;", "_`_", "!", "~~~~", "[ ]", "- [ ] a"];
const mix = (n: number) => rnd() < 0.7 ? Array.from({ length: 2 + Math.floor(rnd() * 8) }, () => L[Math.floor(rnd() * L.length)]).join("\n") : soup(n);
const soup = (n: number) => Array.from({ length: 1 + Math.floor(rnd() * n) }, () => T[Math.floor(rnd() * T.length)]).join("");
/** drawn by the site, it loads something from elsewhere */
const bad = (md: string) => /<[^a>/][^>]*(?:src|href|background|poster)="?https:..evil/.test(renderMarkdown(md));
const safe = T.filter((t) => !t.includes("evil"));
/** what the article has before the change: nothing from elsewhere */
const b = () => (rnd() < 0.6
  ? Array.from({ length: Math.floor(rnd() * 6) }, () => L[Math.floor(rnd() * L.length)]!).filter((l) => !l.includes("evil")).join("\n") + ["", "\n", "\n\n"][Math.floor(rnd() * 3)]
  : Array.from({ length: Math.floor(rnd() * 8) }, () => safe[Math.floor(rnd() * safe.length)]).join(""));
it("lets nothing load from elsewhere, whatever pieces of markdown are put together", () => {
  for (let i = 0; i < 1500; i++) {
    const t = mix(14);
    expect(bad(withoutOutsideMedia(t).text), JSON.stringify(t)).toBe(false);
    const before = b();
    const after = rnd() < 0.4 ? "" : Array.from({ length: Math.floor(rnd() * 5) }, () => safe[Math.floor(rnd() * safe.length)]).join("");
    const put = withoutOutsideMedia(t, { was: "舊", before, after }).text;
    const now = joinedApart(before, put, after);
    if (!reachesMedia(`${before}舊${after}`, now, before.length, put)) expect(bad(now), JSON.stringify([before, t, after])).toBe(false);
  }
}, 20_000); // 1500 texts take a few seconds: more beside the other suites
