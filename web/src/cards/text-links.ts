/** only the characters an address is written with, so 「https://example.com，很好」 ends at the comma */
const ADDRESS = /^https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/i;

const count = (s: string, c: string) => s.split(c).length - 1;

/** an address on its own without the punctuation of the sentence around it; a bracket it opened itself stays */
function withoutSentence(url: string): string {
  let end = url.length;
  for (; end > 0; end--) {
    const last = url[end - 1]!;
    const kept = url.slice(0, end);
    if (".,;:!?'*".includes(last)) continue;
    if (last === ")" && count(kept, ")") > count(kept, "(")) continue;
    if (last === "]" && count(kept, "]") > count(kept, "[")) continue;
    break;
  }
  return url.slice(0, end);
}

/** what a sticky note may link to: a web page or a mail address, never a script or a path of this site */
export function isOutsideAddress(url: string): boolean {
  try { return /^(https?|mailto):$/.test(new URL(url).protocol); } catch { return false; }
}

/** the address a text starts with (written on its own, without brackets), or undefined */
export function addressAt(src: string): string | undefined {
  const m = ADDRESS.exec(src);
  const end = m ? src.slice(0, m[0].length + 1).search(/\[\[|==\{/) : -1;
  // a mention or a background right after it is not part of it
  const url = m && withoutSentence(end < 0 ? m[0] : m[0].slice(0, end));
  return url && isOutsideAddress(url) ? url : undefined;
}
