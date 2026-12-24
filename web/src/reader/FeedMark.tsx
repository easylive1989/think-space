import type { FeedListItem } from "@think/shared";

/** a subscription's mark: its name's first letter on one of a few colours, picked by its id (管理訂閱 and the inbox's side) */
export function FeedMark({ feed, size }: { feed: FeedListItem; size?: "lg" }) {
  const hue = [...feed.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 6;
  const letter = Array.from(feed.title.trim())[0]?.toUpperCase() ?? "?";
  return <span className={`feed-mark hue-${hue}${size ? ` ${size}` : ""}`} aria-hidden="true">{letter}</span>;
}
