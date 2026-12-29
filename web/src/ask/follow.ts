import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** this near its end, the conversation is read at its end */
const NEAR = 48;

export interface Scrolled { top: number; height: number; view: number }

/**
 * whether the conversation still follows its end, after a scroll: at the end it does; scrolled up from where it was it
 * no longer does. What only grew below (its top as it was) changes nothing: an answer may come longer than the dialog.
 */
export function followsAfter(following: boolean, lastTop: number, now: Scrolled): boolean {
  if (now.height - now.top - now.view <= NEAR) return true;
  return now.top < lastTop ? false : following;
}

/**
 * 問 AI's conversation keeps its end in sight as an answer comes, and as anything under it does (the quick replies, the
 * saved note, a picture), unless the owner scrolled up to read (docs/adr/0120-ask-follows-the-answer.md). What they say themselves
 * takes it to the end again; another conversation is read from its top, unless it is being answered.
 */
export function useFollowEnd(scroller: RefObject<HTMLElement | null>, of: { threadId: string | null; lastJobId?: string; running: boolean; held: boolean }) {
  const following = useRef(false);
  const lastTop = useRef(0);
  const { threadId, lastJobId, running, held } = of;

  const toEnd = () => {
    const el = scroller.current;
    if (!el || !following.current) return;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  };

  const was = useRef({ threadId, held });
  useLayoutEffect(() => {
    const other = was.current.threadId !== threadId || (was.current.held && !held);
    was.current = { threadId, held };
    if (other) following.current = false;
    // the one before was scrolled to its own place
    if (other && !held && scroller.current) scroller.current.scrollTop = lastTop.current = 0;
    if (running) following.current = true;
    toEnd();
  }, [threadId, lastJobId, held]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      // (closed, the dialog has no size: nothing was scrolled)
      if (!el.clientHeight) return;
      following.current = followsAfter(following.current, lastTop.current, { top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight });
      lastTop.current = el.scrollTop;
    };
    // opening what an answer looked at, or an error's words: read there, not pushed up by what opens
    const onClick = (e: MouseEvent) => { if ((e.target as Element).closest("summary")) following.current = false; };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("click", onClick);
    return () => { el.removeEventListener("scroll", onScroll); el.removeEventListener("click", onClick); };
  }, []);

  // whatever makes the conversation longer or its room smaller; its content is another element as conversations change
  const sizes = useRef<ResizeObserver | null>(null);
  const content = useRef<Element | null>(null);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !scroller.current) return;
    const watch = new ResizeObserver(toEnd);
    watch.observe(scroller.current);
    sizes.current = watch;
    return () => { watch.disconnect(); sizes.current = null; content.current = null; };
  }, []);
  useEffect(() => {
    const now = scroller.current?.firstElementChild ?? null;
    if (!sizes.current || now === content.current) return;
    if (content.current) sizes.current.unobserve(content.current);
    if (now) sizes.current.observe(now);
    content.current = now;
  });
}
