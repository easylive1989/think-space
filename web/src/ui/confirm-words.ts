/** the question is the title and what comes after it the words under it; one long question goes under what would be done */
export function inTwo(text: string, label: string): { title: string; body?: string } {
  let depth = 0;
  for (let i = 0; i < text.length - 1; i++) {
    const c = text[i]!;
    // (a name in quotes, 「…」 or “…”, may have a question of its own)
    if (/[「“]/.test(c)) depth++;
    else if (/[」”]/.test(c)) depth--;
    else if (depth === 0 && /[？?]/.test(c)) return { title: text.slice(0, i + 1), body: text.slice(i + 1).trim() };
  }
  return text.length > 24 ? { title: label, body: text } : { title: text };
}
