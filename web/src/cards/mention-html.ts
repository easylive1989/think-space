import { MENTION_RE } from "@think/shared";

/** what goes into HTML as text */
export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** how one mention is shown: its current label and state, decided by the caller */
export type MentionView = (id: string, storedLabel: string) => { label: string; className: string; title?: string };
export const asStored: MentionView = (_, label) => ({ label, className: "mention" });

export const mentionLink = (id: string, storedLabel: string, view: MentionView) => {
  const v = view(id, storedLabel);
  const title = v.title ? ` title="${escapeHtml(v.title)}"` : "";
  return `<a class="${escapeHtml(v.className)}" data-mention="${id}"${title}>${escapeHtml(v.label)}</a>`;
};

/** plain text as HTML, its mentions as links: the plain parts and the labels escaped apart, so nothing twice */
export function textWithMentions(text: string, view: MentionView = asStored): string {
  let html = "";
  let last = 0;
  for (const m of text.matchAll(MENTION_RE)) {
    html += escapeHtml(text.slice(last, m.index));
    html += mentionLink(m[1]!, m[2]!, view);
    last = m.index! + m[0].length;
  }
  return html + escapeHtml(text.slice(last));
}
