import { imagesIn, joinedApart, MENTION_RE, reachesMedia, withoutOutsideMedia } from "@think/shared";

/**
 * AI 生成's edits of an article (docs/superpowers/specs/2026-11-25-ai-agent-design.md 2.1): the agent sees the
 * article as it is and changes pieces of it (`old` → `new`), so nothing it does not mean to touch moves. What it
 * brings is checked as it lands:
 *  - a new mention stays only when it points at something that is there (the owner may open it); a made-up one is
 *    its words
 *  - a new image or video stays only when it is the site's own (/api/files/…, /api/videos/…, /api/pages/…): one
 *    from elsewhere would be loaded by the owner's browser, and its address could carry the article away
 *  - raw HTML tags it brings are made words (&lt;), and so is any image not written plainly (![x][r]): either could
 *    load something from elsewhere as the owner reads (shared/src/outside-media.ts)
 *  - an edit may not begin or end inside a mention, image, link, inline code or HTML tag: it takes all of it or none.
 *    Nor may it change the address an image by reference is read from
 * Removing mentions or images is allowed (the owner may mean it) and counted, as are links to elsewhere it adds.
 */

export interface PatchNotes {
  removedMentions: number;
  removedImages: number;
  addedLinks: number;
  /** what it brought that could not stay: made-up mentions, images from elsewhere */
  dropped: number;
}

export type PatchResult = { ok: true; body: string; notes: PatchNotes } | { ok: false; error: string };

export interface PatchRules {
  /** which of these ids a mention may point at */
  mentionable: (ids: string[]) => Set<string>;
}

const LINK = /!?\[[^\]\n]*\]\(\s*<?https?:\/\//g;
/** pieces an edit takes whole or not at all */
const PIECES = new RegExp([
  MENTION_RE.source,
  "!\\[[^\\]\\n]*\\]\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)",
  "\\[[^\\]\\n]*\\]\\((?:\\\\[^\\s]|[^()\\s\\\\]|\\([^()\\s]*\\))*(?:\\s+\"[^\"\\n]*\")?\\)",
  "(?<ticks>`+)[^\\n]*?\\k<ticks>(?!`)",
].join("|"), "g");

const count = (re: RegExp, s: string) => [...s.matchAll(re)].length;
/** links to elsewhere, not images */
const links = (s: string) => [...s.matchAll(LINK)].filter((m) => !m[0].startsWith("!")).length;
const mentionIds = (s: string) => [...s.matchAll(MENTION_RE)].map((m) => m[1]!);

/** where `old` is in `text`: its one place, or why not */
function placeOf(text: string, old: string): { at: number } | { error: string } {
  if (!old) return { error: "old 不能是空的。" };
  const at = text.indexOf(old);
  if (at < 0) return { error: `文章裡找不到這段：「${clip(old)}」。請先用 read_article 重讀，照原文一字不差地抄。` };
  if (text.indexOf(old, at + 1) >= 0) return { error: `這段在文章裡出現不只一次：「${clip(old)}」。請多帶一點前後文，讓它只出現一次。` };
  for (const m of text.matchAll(PIECES)) {
    const a = m.index!, b = a + m[0].length;
    const cuts = (p: number) => p > a && p < b;
    if (cuts(at) || cuts(at + old.length)) {
      return { error: `這段的開頭或結尾切在提及、圖片、連結或程式碼的中間：「${clip(m[0])}」。請把它整個包進去。` };
    }
  }
  return { at };
}

const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);

/** what the agent brings, with what may not stay taken out; before: what it replaces (its own pieces may stay) */
function settleNew(text: string, before: string, rules: PatchRules, around: { before: string; after: string }): { text: string; notes: PatchNotes } {
  const had = new Set(mentionIds(before));
  const fresh = mentionIds(text).filter((id) => !had.has(id));
  const there = fresh.length ? rules.mentionable([...new Set(fresh)]) : new Set<string>();
  let dropped = 0;
  const named = text.replace(/\0/g, "").replace(MENTION_RE, (whole, id: string, label: string) => {
    if (had.has(id) || there.has(id)) return whole;
    dropped++;
    return label || id;
  });
  const { text: out, dropped: media } = withoutOutsideMedia(named, { was: before, ...around });
  dropped += media;
  const notes: PatchNotes = {
    removedMentions: Math.max(0, mentionIds(before).length - mentionIds(out).length),
    removedImages: Math.max(0, imagesIn(before).length - imagesIn(out).length),
    addedLinks: Math.max(0, links(out) - links(before)),
    dropped,
  };
  return { text: out, notes };
}

const REACHES = "這會改到圖片或 HTML 標籤的一部分，或圖片用參照寫的網址。請把圖片或標籤整個包進去，圖片的網址直接寫在圖片裡。";

const add = (a: PatchNotes, b: PatchNotes): PatchNotes => ({
  removedMentions: a.removedMentions + b.removedMentions, removedImages: a.removedImages + b.removedImages,
  addedLinks: a.addedLinks + b.addedLinks, dropped: a.dropped + b.dropped,
});
const NO_NOTES: PatchNotes = { removedMentions: 0, removedImages: 0, addedLinks: 0, dropped: 0 };

/** the edits one after another; one that cannot be made and none are */
export function applyEdits(body: string, edits: readonly { old: string; new: string }[], rules: PatchRules): PatchResult {
  if (!edits.length) return { ok: false, error: "edits 是空的。" };
  let text = body;
  let notes = NO_NOTES;
  for (const [i, edit] of edits.entries()) {
    const place = placeOf(text, edit.old);
    if ("error" in place) return { ok: false, error: edits.length > 1 ? `第 ${i + 1} 個修改：${place.error}（全部都沒有改）` : place.error };
    const around = { before: text.slice(0, place.at), after: text.slice(place.at + edit.old.length) };
    const settled = settleNew(edit.new, edit.old, rules, around);
    const next = joinedApart(around.before, settled.text, around.after);
    if (reachesMedia(text, next, place.at, settled.text)) return { ok: false, error: edits.length > 1 ? `第 ${i + 1} 個修改：${REACHES}（全部都沒有改）` : REACHES };
    text = next;
    notes = add(notes, settled.notes);
  }
  return { ok: true, body: text, notes };
}

/**
 * new text as blocks of its own: after the line where `after` ends (it must be there once), or at the end. The text
 * is put on lines of its own, a blank line around it.
 */
export function insertText(body: string, text: string, after: string | undefined, rules: PatchRules): PatchResult {
  if (!text.trim()) return { ok: false, error: "text 是空的。" };
  let at = body.length;
  if (after) {
    const place = placeOf(body, after);
    if ("error" in place) return { ok: false, error: place.error };
    const end = body.indexOf("\n", place.at + after.length);
    at = end < 0 ? body.length : end;
  }
  const head = body.slice(0, at).replace(/\s+$/, "");
  const tail = body.slice(at).replace(/^\s+/, "");
  const settled = settleNew(text.trim(), "", rules, { before: head && `${head}\n\n`, after: tail && `\n\n${tail}` });
  const joined = [head, settled.text, tail].filter((s) => s !== "").join("\n\n");
  if (reachesMedia(body, joined, 0)) return { ok: false, error: REACHES };
  return { ok: true, body: tail ? joined : `${joined}\n`, notes: settled.notes };
}

/** a short line for the owner about what an edit took out or could not keep, or "" */
export function notesLine(notes: PatchNotes): string {
  const parts = [
    notes.removedMentions ? `拿掉了 ${notes.removedMentions} 個提及` : "",
    notes.removedImages ? `拿掉了 ${notes.removedImages} 張圖` : "",
    notes.addedLinks ? `加了 ${notes.addedLinks} 個外部連結` : "",
    notes.dropped ? `${notes.dropped} 個找不到的提及或外部圖片改成文字` : "",
  ].filter(Boolean);
  return parts.join("、");
}
