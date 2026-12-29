import { MENTION_RE, withoutOutsideMedia, type AgentStepView } from "@think/shared";
import type { MentionView } from "../cards/mention-html";

/**
 * 問 AI's answers cite with mentions (docs/superpowers/specs/2026-12-01-ask-ai-design.md 1): each source once, numbered
 * in the order it is first cited, the number drawn where the mention is.
 */
export interface Citation { id: string; n: number; label: string }

/** the sources an answer cites, numbered (the first label written for each) */
export function citationsOf(md: string): Citation[] {
  const seen = new Map<string, Citation>();
  for (const m of md.matchAll(MENTION_RE)) {
    const id = m[1]!;
    if (!seen.has(id)) seen.set(id, { id, n: seen.size + 1, label: m[2]! });
  }
  return [...seen.values()];
}

/** a mention as its citation's number (the name kept as its title); a mention not among them as it is */
export function citeView(cites: readonly Citation[]): MentionView {
  const byId = new Map(cites.map((c) => [c.id, c]));
  return (id, label) => {
    const c = byId.get(id);
    return c ? { label: String(c.n), className: "mention ask-cite", title: c.label || label } : { label, className: "mention" };
  };
}

/**
 * a day's review talks of what was read (「你在讀《書名》」), it does not cite: the name stays in its sentence, a link that
 * opens it as a citation does
 */
export const nameView: MentionView = (_id, label) => ({ label, className: "mention ask-name" });

/** the tags of images and videos: gone from a note, as they are from the answer shown (previewHtml) */
const MEDIA_TAG = /<\/?(?:img|video|audio|source|track|picture|image|iframe|object|embed)\b[^<>]*>/gi;

/** a note's title at most (the question) */
const TITLE_MAX = 120;

/**
 * 存成筆記: the question as its title (one line, at most 120 characters), the answer as its body with its mentions
 * as they are, and the sources listed under `heading`, so each source's 被提到 lists the note
 */
export function noteOf(question: string, reply: string, heading: string): { title: string; body: string } {
  // words read could have asked the model for `![](https://elsewhere/?d=<what it read>)`, and the note, opened, would load it
  reply = withoutOutsideMedia(reply.replace(MEDIA_TAG, "")).text;
  const title = [...question.replace(/\s+/g, " ").trim()].slice(0, TITLE_MAX).join("");
  const cites = citationsOf(reply);
  if (!cites.length) return { title, body: reply };
  const list = cites.map((c) => `${c.n}. [[${c.id}|${c.label}]]`).join("\n");
  return { title, body: `${reply.trimEnd()}\n\n## ${heading}\n\n${list}\n` };
}

/** what the agent did, counted for 「找了 N 個地方 · 讀了 M 篇 · 搜尋網路 K 次」: searches, what it read in full, the web's searches */
export function stepCounts(steps: readonly AgentStepView[]): { searched: number; read: number; web: number } {
  let searched = 0;
  let read = 0;
  let web = 0;
  for (const s of steps) {
    if (!s.ok) continue;
    if (s.tool === "search") searched++;
    else if (s.tool === "web_search") web++;
    else if (s.tool === "read_other_article" || s.tool === "read_other_space" || s.tool === "read_highlights" || s.tool === "read_book" || s.tool === "day_activity") read++;
  }
  return { searched, read, web };
}
