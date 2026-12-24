import hljs from "highlight.js/lib/common";
import type { CodeHighlighter } from "../cards/markdown";

/** a block with no language this long is left plain rather than guessed at (guessing reads it with every language) */
const GUESS_UP_TO = 20_000;
/** how sure a guess must be: below it, prose or a log is shown plain rather than colored as something it is not */
const SURE_ENOUGH = 7;

/**
 * Colors code by the language its fence names (```python, ```ts…), or, with none named, by the language it most looks
 * like. A language highlight.js does not know is left plain. Its words are wrapped in `<span class="hljs-…">`
 * and nothing else changes, so a highlight's place in the article's text is where it was.
 */
export const highlightCode: CodeHighlighter = (code, lang) => {
  if (lang) {
    const known = hljs.getLanguage(lang);
    if (!known) return null;
    const out = hljs.highlight(code, { language: lang, ignoreIllegals: true });
    return { html: out.value, language: lang.toLowerCase() };
  }
  if (code.length > GUESS_UP_TO) return null;
  const guess = hljs.highlightAuto(code);
  if (!guess.language || guess.relevance < SURE_ENOUGH) return null;
  return { html: guess.value, language: guess.language };
};
