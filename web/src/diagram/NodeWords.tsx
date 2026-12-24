import { memo, useMemo } from "react";
import { MENTION_RE } from "@think/shared";
import { textWithMentions } from "../cards/mention-html";
import { mentionResolver, useMentionSummaries } from "../cards/mention-resolver";
import { summaryView } from "../cards/mention-view";

/** a diagram node's words: its lines, and its mentions as links with their current names */
export const NodeWords = memo(function NodeWords({ text, spaceId, className }: { text: string; spaceId: string; className: string }) {
  const ids = useMemo(() => [...new Set([...text.matchAll(MENTION_RE)].map((m) => m[1]!))], [text]);
  const summaries = useMentionSummaries(ids, mentionResolver);
  const html = useMemo(() => textWithMentions(text, summaryView(summaries, spaceId)), [text, summaries, spaceId]);
  // an empty node keeps a line's height
  return <span className={className} dangerouslySetInnerHTML={{ __html: html || "​" }} />;
});
