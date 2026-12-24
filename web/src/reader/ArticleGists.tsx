import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { placeGists, type BriefSection } from "@think/shared";
import { t } from "../i18n";
import { useGistsShown } from "./gist-toggle";

/**
 * AI 逐段大意 over an article as read (docs/superpowers/specs/2026-12-09-brief-sections-design.md): each part's gist in
 * a place put before the element its part starts at (found by its first words; one whose words are gone is not
 * shown). The page decides where it shows (styles.css, a container query on the reading area): beside the article
 * on a wide one, its gist staying in sight while its part is read, the part being read marked; over its part on a
 * narrow one. The places are not the article's words: highlights and the transcript leave them out.
 */
export function ArticleGists({ body, html, sections }: {
  body: RefObject<HTMLDivElement | null>;
  /** the article as drawn: the places are put in again each time it is */
  html: string;
  sections: readonly BriefSection[] | undefined;
}) {
  const shown = useGistsShown();
  const gists = shown ? sections : undefined;
  const [places, setPlaces] = useState<{ el: HTMLElement; i: number }[]>([]);
  const [now, setNow] = useState(-1);

  useLayoutEffect(() => {
    const root = body.current;
    if (!root) return;
    const clear = () => {
      for (const el of root.querySelectorAll(":scope > .gist-slot")) el.remove();
      for (const el of root.querySelectorAll<HTMLElement>(":scope > [data-gist-start]")) delete el.dataset.gistStart;
    };
    clear();
    if (!gists?.length) { setPlaces([]); return; }
    const children = [...root.children] as HTMLElement[];
    const at = placeGists(gists, children.map((c) => c.textContent ?? ""));
    setPlaces(at.flatMap((n, i) => {
      if (n < 0) return [];
      const slot = document.createElement("div");
      slot.className = "gist-slot";
      children[n]!.before(slot);
      children[n]!.dataset.gistStart = String(i);
      return [{ el: slot, i }];
    }));
    return clear;
  }, [body, html, gists]);

  // each beside-the-article gist stays in sight down the length of its part: its place is as tall as the part
  useEffect(() => {
    const root = body.current;
    if (!root || places.length === 0) return;
    const measure = () => {
      const bottom = root.getBoundingClientRect().bottom;
      places.forEach((p, k) => {
        const next = places[k + 1]?.el.getBoundingClientRect().top ?? bottom;
        p.el.style.setProperty("--gist-h", `${Math.max(0, next - p.el.getBoundingClientRect().top - 12)}px`);
      });
    };
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(root);
    return () => watch?.disconnect();
  }, [body, places]);

  // the part being read: the last one whose start has gone past the top of the page
  useEffect(() => {
    const page = body.current?.closest<HTMLElement>(".reader-main");
    if (!page || places.length === 0) { setNow(-1); return; }
    let frame = 0;
    const read = () => {
      frame = 0;
      const line = page.getBoundingClientRect().top + page.clientHeight / 3;
      let current = -1;
      for (const p of places) if (p.el.getBoundingClientRect().top <= line) current = p.i;
      setNow(current < 0 ? places[0]!.i : current);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
    read();
    page.addEventListener("scroll", onScroll, { passive: true });
    return () => { page.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [body, places]);

  if (!gists) return null;
  return (
    <>
      {places.map((p) => {
        const g = gists[p.i]!;
        const next = gists[p.i + 1]?.at;
        return createPortal(
          <div className="gist-rail">
            <aside className="gist-note" aria-label={t("brief.gistHere")} aria-current={now === p.i ? "true" : undefined}>
              <div className="gist-head">{t("brief.gistHere")}{g.at && <span className="gist-range">{next ? `${g.at}–${next}` : g.at}</span>}</div>
              <div className="gist-title">{g.title}</div>
              <p className="gist-text">{g.gist}</p>
            </aside>
          </div>,
          p.el, `${p.i}`,
        );
      })}
    </>
  );
}
