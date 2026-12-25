import "foliate-js/view.js";
import { collapse, compare } from "foliate-js/epubcfi.js";
import { Overlayer } from "foliate-js/overlayer.js";
import { searchMatcher } from "foliate-js/search.js";
import { textWalker } from "foliate-js/text-walker.js";
import type { Annotation, DrawFunction, RelocateDetail, View } from "foliate-js/view.js";
import { useEffect, useRef, useState } from "react";
import type { HighlightColor } from "@think/shared";
import { ebookFileUrl } from "../api/client";
import { rangeAt } from "../highlights/paint";
import { openInSafari } from "../ui/home-screen-links";
import { openEpub, type EPUB } from "./epub-book";
import { DEFAULT_LOOK, lookCss, THEMES } from "./epub-look";
import { pagesWay, swipeVelocity } from "./epub-swipe";
import { epubToc, firstMatchFrom, pageLabel, pageShows, startCfi, stepMatch, tapSide, wheelTurn, type WheelState } from "./epub-position";
import { cleanEpubQuote } from "./quote";
import { pictureAt, type BookPicture } from "./epub-picture";
import { PictureZoom } from "./PictureZoom";
import { selectionSource } from "../shell/ask-launch";
import type { FormatReaderProps, ReaderSelection } from "./reader-types";
import { t } from "../i18n";

/** a selection is offered once it stops changing */
const SELECT_DELAY_MS = 200;
/** a search starts once the query stops changing (each one reads the whole book) */
const FIND_DELAY_MS = 300;
/** a search's matches; the match shown */
const MATCH_COLOR = "#fde047";
const CURRENT_COLOR = "#f97316";
/** a highlight's colour as foliate-js draws it (at its overlay's opacity); one being shown blinks in FOCUS_COLOR */
const HIGHLIGHT_FILL: Record<HighlightColor, string> = { yellow: "#facc15", green: "#22c55e", blue: "#3b82f6", pink: "#ec4899" };
const FOCUS_COLOR = "#f97316";
/** on, off, on, off: how long each lasts */
const FLASH_MS = [450, 200, 450, 200];

const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;
const oneLine = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
/** where a key is typed into, not a key for turning pages */
const TYPING = "input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='dialog'], dialog";

/** the pages laid out: two columns side by side on a wide screen, one on a phone */
function layOut(view: View, phone: boolean) {
  const pages = view.renderer;
  pages.setAttribute("flow", "paginated");
  pages.setAttribute("margin", phone ? "28px" : "44px");
  pages.setAttribute("gap", phone ? "8%" : "6%");
  pages.setAttribute("max-inline-size", "680px");
  pages.setAttribute("max-column-count", phone ? "1" : "2");
  // a swipe follows the finger and, let go, slides on to the page (foliate-js animates only with this); the turns we
  // ask for (keys, wheel, taps, arrows) take it off while they run, so they stay instant
  pages.setAttribute("animated", "");
}

/**
 * An EPUB in foliate-js's view: a chapter at a time in an iframe, cut into pages that turn left and right (as the book
 * itself goes: a book set vertically turns from right to left). Keys, the wheel, a swipe, a tap at a side (phone) or
 * the arrows at the sides (desktop) turn the pages. The book's own scripts never run: the site's CSP holds in its
 * iframes, and foliate-js leaves out its script files. Lazy: the only module that brings in foliate-js's view.
 */
export default function EpubReader({ book, mark, part, highlights, phone, look = DEFAULT_LOOK, control, events }: FormatReaderProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const on = useRef(events);
  on.current = events;
  const lookNow = useRef(look);
  lookNow.current = look;
  const phoneNow = useRef(phone);
  phoneNow.current = phone;
  const highlightsNow = useRef(highlights);
  highlightsNow.current = highlights;
  /** draws the highlights as they are now (they changed) */
  const syncHighlights = useRef(() => {});
  useEffect(() => syncHighlights.current(), [highlights]);
  // where to open is read once, as the book opens
  const opening = useRef({
    at: startCfi(book, mark?.locator),
    // a chapter (a citation of 問 AI): its place in the spine; the first is asked for as the book's start (0 is no place)
    part: !mark && part ? (part === 1 ? { fraction: 0 } : part - 1) : undefined,
    marked: mark?.locator.kind === "epub" ? mark.locator.cfi : undefined,
    markedId: mark?.id,
  });
  const [rtl, setRtl] = useState(false);
  /** turns the page to a side, as the keys do */
  const turner = useRef<(side: "left" | "right") => void>(() => undefined);
  /** a picture of the book, opened large */
  const [picture, setPicture] = useState<BookPicture | null>(null);

  useEffect(() => {
    const host = hostRef.current!;
    const view = document.createElement("foliate-view") as View;
    pagesRef.current!.append(view);
    const { at, part: atPart, marked, markedId } = opening.current;
    const listen = new AbortController();
    const { signal } = listen;
    let alive = true;
    let epub: EPUB | null = null;
    const coarse = matchMedia("(pointer: coarse)");
    // foliate-js drops a move asked for while it is still turning a page (and a moment after): the last one asked waits
    let moving = false;
    let queued: (() => Promise<unknown>) | null = null;
    const turn = (move: () => Promise<unknown>) => {
      if (moving) { queued = move; return; }
      moving = true;
      view.renderer.removeAttribute("animated");
      move().catch(() => undefined).finally(() => {
        moving = false;
        view.renderer.setAttribute("animated", "");
        const next = queued;
        queued = null;
        if (next && alive) turn(next);
      });
    };
    turner.current = (side) => turn(() => (side === "left" ? view.goLeft() : view.goRight()));
    // a swipe turns the page once it has carried it a little way (foliate-js on its own wants half the page): where the
    // finger first touched is where the swipe is counted from
    let swipeFrom = 0;
    const swipeBegan = () => { swipeFrom = view.renderer.start; };
    const turnSooner = () => {
      const pages = view.renderer;
      const snap = pages.snap.bind(pages);
      pages.addEventListener("touchstart", swipeBegan, { signal, passive: true });
      pages.snap = (vx, vy) => {
        const doc = pages.getContents()[0]?.doc;
        if (!doc) { snap(vx, vy); return; }
        const { vertical, rtl } = pagesWay(doc);
        const at = { from: swipeFrom, start: pages.start, size: pages.size, rtl };
        if (vertical) snap(vx, swipeVelocity({ ...at, velocity: vy }));
        else snap(swipeVelocity({ ...at, velocity: vx }), vy);
      };
    };
    /** a tap at a side turns the page where there are no arrows to press (a phone, a tablet) */
    const tapsTurn = () => phoneNow.current || coarse.matches;

    // marks on the text, by CFI: a search's matches, and the book's highlights; drawn when their chapter is shown,
    // again whenever it is shown again (a search's match over a highlight at the same place, while it is shown)
    const marks = new Map<string, { index: number; color: string }>();
    const drawnHighlights = new Map<string, { id: string; index: number; color: HighlightColor }>();
    const indexOf = (cfi: string) => {
      try {
        const index = view.resolveNavigation(cfi)?.index;
        return index === undefined || index < 0 ? undefined : index;
      } catch {
        return undefined;
      }
    };
    const redraw = (cfi: string) => { view.addAnnotation({ value: cfi }).catch(() => undefined); };
    const draw = (cfi: string, color: string) => {
      const index = indexOf(cfi);
      if (index === undefined) return;
      marks.set(cfi, { index, color });
      redraw(cfi);
    };
    const undraw = (cfi: string) => {
      if (!marks.delete(cfi)) return;
      if (drawnHighlights.has(cfi)) redraw(cfi);
      else view.deleteAnnotation({ value: cfi }).catch(() => undefined);
    };
    /** the highlight blinking now (shown, as gone to), and whether it is lit */
    let flashing: { cfi: string; on: boolean } | null = null;
    let flashTimers: ReturnType<typeof setTimeout>[] = [];
    const flash = (cfi: string) => {
      for (const timer of flashTimers) clearTimeout(timer);
      let at = 0;
      flashTimers = [...FLASH_MS, 0].map((ms, i) => {
        const timer = setTimeout(() => {
          flashing = i < FLASH_MS.length ? { cfi, on: i % 2 === 0 } : null;
          redraw(cfi);
        }, at);
        at += ms;
        return timer;
      });
    };
    view.addEventListener("draw-annotation", (e) => {
      const { draw: drawWith, annotation } = (e as CustomEvent<{ draw: (f: DrawFunction, o: object) => void; annotation: Annotation }>).detail;
      const value = annotation.value;
      const highlight = drawnHighlights.get(value);
      const color = marks.get(value)?.color
        ?? (flashing?.cfi === value && flashing.on ? FOCUS_COLOR : highlight && HIGHLIGHT_FILL[highlight.color]);
      if (color) drawWith(Overlayer.highlight, { color });
    }, { signal });
    view.addEventListener("create-overlay", (e) => {
      const { index } = (e as CustomEvent<{ index: number }>).detail;
      for (const [value, m] of marks) if (m.index === index) redraw(value);
      for (const [value, h] of drawnHighlights) if (h.index === index && !marks.has(value)) redraw(value);
    }, { signal });

    /** a highlight to show once the book is open and it is known: the one a mention opened the book at */
    let toFlash = markedId ?? null;
    let isOpen = false;
    syncHighlights.current = () => {
      if (!isOpen) return;
      const now = new Map<string, { id: string; color: HighlightColor }>();
      for (const h of highlightsNow.current) if (h.locator?.kind === "epub") now.set(h.locator.cfi, { id: h.id, color: h.color });
      for (const cfi of [...drawnHighlights.keys()]) {
        if (now.has(cfi)) continue;
        drawnHighlights.delete(cfi);
        if (!marks.has(cfi)) view.deleteAnnotation({ value: cfi }).catch(() => undefined);
      }
      for (const [cfi, h] of now) {
        const was = drawnHighlights.get(cfi);
        if (was && was.color === h.color && was.id === h.id) continue;
        const index = was?.index ?? indexOf(cfi);
        if (index === undefined) continue;
        drawnHighlights.set(cfi, { ...h, index });
        if (!marks.has(cfi)) redraw(cfi);
      }
      if (toFlash) {
        const cfi = [...drawnHighlights].find(([, h]) => h.id === toFlash)?.[0];
        if (cfi) { toFlash = null; flash(cfi); }
      }
    };
    /** the highlight under a point in a chapter's document, and its range there */
    const highlightAt = (doc: Document, index: number, x: number, y: number) => {
      const here: [string, Range[]][] = [];
      for (const [cfi, h] of drawnHighlights) {
        if (h.index !== index) continue;
        try {
          const range = view.resolveNavigation(cfi)?.anchor?.(doc);
          if (range) here.push([h.id, [range]]);
        } catch {
          // a place this chapter no longer has
        }
      }
      return rangeAt(here, x, y);
    };

    view.addEventListener("relocate", (e) => {
      const d = (e as CustomEvent<RelocateDetail>).detail;
      on.current.onSelect(null);
      if (!d.cfi) return;
      // a page with nothing on it yet (foliate-js tells of one as a chapter is laid out) is no move from the passage
      const blank = !d.range || d.range.collapsed;
      const label = pageLabel(view.renderer.page, view.renderer.pages);
      on.current.onLocation({
        locator: { kind: "epub", cfi: d.cfi },
        fraction: round(Math.min(Math.max(d.fraction ?? 0, 0), 1), 4),
        ...(oneLine(d.tocItem?.label) ? { chapter: oneLine(d.tocItem?.label) } : {}),
        ...(label ? { pageLabel: label } : {}),
        ...(marked ? { atHighlight: blank || pageShows(d.cfi, marked, { compare, collapse }) } : {}),
      });
    }, { signal });
    // a link out of the book opens in a new tab, never with a hold on this one
    view.addEventListener("external-link", (e) => {
      e.preventDefault();
      const { href } = (e as CustomEvent<{ href: string }>).detail;
      if (/^(https?|mailto):/i.test(href) && !openInSafari(href)) window.open(href, "_blank", "noopener,noreferrer");
    }, { signal });

    // 問 AI quotes what is selected in a chapter's iframe, which the page's own selection does not hold
    signal.addEventListener("abort", selectionSource(() => {
      for (const { doc } of view.renderer?.getContents() ?? []) {
        const selection = doc.getSelection();
        if (selection && !selection.isCollapsed) return cleanEpubQuote(selection.toString()) || null;
      }
      return null;
    }));

    /** what is selected in the book now, its place and chapter, and where under it to offer sending it */
    const selected = (): ReaderSelection | null => {
      const hostBox = host.getBoundingClientRect();
      for (const { doc, index } of view.renderer?.getContents() ?? []) {
        const selection = doc.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) continue;
        const range = selection.getRangeAt(0);
        const quote = cleanEpubQuote(selection.toString());
        const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
        if (!quote || !frame) return null;
        // the chapter's iframe is as wide as all its pages; only what is on the screen counts
        const shown = [...range.getClientRects()]
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => ({ left: r.left + frame.left, right: r.right + frame.left, top: r.top + frame.top, bottom: r.bottom + frame.top }))
          .filter((r) => r.right > hostBox.left && r.left < hostBox.right && r.bottom > hostBox.top && r.top < hostBox.bottom);
        if (shown.length === 0) return null;
        const bottom = Math.max(...shown.map((r) => r.bottom));
        const left = Math.min(...shown.map((r) => r.left));
        const right = Math.max(...shown.map((r) => r.right));
        return {
          quote,
          locator: { kind: "epub", cfi: view.getCFI(index, range) },
          where: oneLine(view.getProgressOf(index, range).tocItem?.label),
          button: {
            top: Math.min(bottom + 8, hostBox.bottom - 44),
            left: Math.min(Math.max((left + right) / 2, hostBox.left + 64), hostBox.right - 64),
          },
        };
      }
      return null;
    };
    let selectTimer: ReturnType<typeof setTimeout> | undefined;
    const selectionMoved = () => {
      clearTimeout(selectTimer);
      selectTimer = setTimeout(() => { if (alive) on.current.onSelect(selected()); }, SELECT_DELAY_MS);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as Element | null;
      // nor in the space beside the book, whose keys are its own
      if (target?.closest?.(TYPING) || target?.closest?.(".space-panel-wrap")) return;
      const space = e.key === " ";
      // a button or link pressed with the space bar
      if (space && target?.closest?.("button, a")) return;
      if (e.key === "ArrowLeft") turn(() => view.goLeft());
      else if (e.key === "ArrowRight") turn(() => view.goRight());
      else if (e.key === "ArrowUp" || e.key === "PageUp" || (space && e.shiftKey)) turn(() => view.prev());
      else if (e.key === "ArrowDown" || e.key === "PageDown" || space) turn(() => view.next());
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, { signal });

    let wheel: WheelState = { at: -Infinity, turned: false };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      const r = wheelTurn(wheel, e.deltaX, e.deltaY, Date.now());
      wheel = r.state;
      if (r.turn === "next") turn(() => view.next());
      else if (r.turn === "prev") turn(() => view.prev());
      else if (r.turn === "left") turn(() => view.goLeft());
      else if (r.turn === "right") turn(() => view.goRight());
    };
    host.addEventListener("wheel", onWheel, { signal, passive: false });

    /** a tap or click at x on the screen: the middle shows or hides the bar, a side turns the page (where taps do) */
    const tapped = (x: number) => {
      const box = host.getBoundingClientRect();
      const side = tapSide(x, box.left, box.width);
      if (side === "middle") on.current.onTap();
      else if (tapsTurn()) turn(() => (side === "left" ? view.goLeft() : view.goRight()));
    };
    host.addEventListener("click", (e) => {
      if ((e.target as Element).closest("button")) return;
      tapped(e.clientX);
    }, { signal });

    // each chapter is a document of its own, in its own iframe: keys, the wheel, taps and selections there too
    view.addEventListener("load", (e) => {
      const { doc, index } = (e as CustomEvent<{ doc: Document; index: number }>).detail;
      doc.addEventListener("keydown", onKey);
      // the reader's own keys (Ctrl/⌘+F, Ctrl/⌘+K, Escape) and a press away from what is open over the book are the
      // page's: they go on to it, as from the book (the browser's own find stays shut when the reader takes the key)
      doc.addEventListener("keydown", (ev) => {
        if (ev.key !== "Escape" && !ev.ctrlKey && !ev.metaKey) return;
        const copy = new KeyboardEvent("keydown", {
          key: ev.key, code: ev.code, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, shiftKey: ev.shiftKey, altKey: ev.altKey,
          bubbles: true, cancelable: true,
        });
        host.dispatchEvent(copy);
        if (copy.defaultPrevented) ev.preventDefault();
      });
      doc.addEventListener("touchstart", swipeBegan, { passive: true });
      doc.addEventListener("pointerdown", () => host.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
      doc.addEventListener("wheel", onWheel, { passive: false });
      doc.addEventListener("selectionchange", selectionMoved);
      doc.addEventListener("click", (ev) => {
        if ((ev.target as Element).closest?.("a[href]")) return;
        if (!(doc.getSelection()?.isCollapsed ?? true)) return;
        const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
        if (!frame) return;
        // a picture opens large, and neither turns the page nor shows the bar
        const shownLarge = pictureAt(ev.target);
        if (shownLarge) { setPicture(shownLarge); return; }
        // a tap on a highlight offers what can be done with it, and neither turns the page nor shows the bar
        const hit = highlightAt(doc, index, ev.clientX, ev.clientY);
        if (hit) {
          const box = host.getBoundingClientRect();
          on.current.onHighlight?.(hit.id, {
            top: Math.min(hit.rect.bottom + frame.top + 8, box.bottom - 44),
            left: Math.min(Math.max(frame.left + ev.clientX, box.left + 64), box.right - 64),
          });
          return;
        }
        tapped(frame.left + ev.clientX);
      });
    }, { signal });

    // a search reads the whole book, a chapter at a time, and shows the first match from where the reader is
    let matches: string[] = [];
    let current = -1;
    let searching = false;
    let query = "";
    let findToken = 0;
    let findTimer: ReturnType<typeof setTimeout> | undefined;
    const report = () => on.current.onFind({ current: current + 1, total: matches.length, searching });
    const show = (i: number) => {
      const before = matches[current];
      if (before) draw(before, MATCH_COLOR);
      current = i;
      const match = matches[i];
      if (!match) return;
      draw(match, CURRENT_COLOR);
      turn(() => view.goTo(match));
    };
    const clearFind = () => {
      for (const m of matches) undraw(m);
      matches = [];
      current = -1;
    };
    const runFind = async (q: string, token: number) => {
      const matcher = searchMatcher(textWalker, { defaultLocale: view.language, matchCase: false, matchDiacritics: false, matchWholeWords: false });
      const here = view.lastLocation?.cfi;
      for (const [index, section] of (epub?.sections ?? []).entries()) {
        const doc = await section.createDocument().catch(() => null);
        if (token !== findToken) return;
        if (!doc) continue;
        for (const { range } of matcher(doc, q)) {
          const cfi = view.getCFI(index, range);
          matches.push(cfi);
          draw(cfi, MATCH_COLOR);
        }
        if (current < 0) {
          const first = firstMatchFrom(matches, here, compare);
          if (first >= 0) show(first);
        }
        report();
      }
      searching = false;
      if (current < 0 && matches.length) show(0);
      report();
    };

    control.current = {
      goTo(item) {
        const target = item.target;
        if (typeof target === "string") turn(() => view.goTo(target));
      },
      find(q, { again, previous }) {
        if (again && q === query && matches.length) {
          show(stepMatch(current, matches.length, previous));
          report();
          return;
        }
        query = q;
        findToken++;
        clearTimeout(findTimer);
        clearFind();
        searching = true;
        report();
        const token = findToken;
        findTimer = setTimeout(() => {
          runFind(q, token).catch(() => {
            if (token !== findToken) return;
            searching = false;
            report();
          });
        }, again ? 0 : FIND_DELAY_MS);
      },
      closeFind() {
        findToken++;
        clearTimeout(findTimer);
        clearFind();
        searching = false;
        query = "";
      },
      show(h) {
        if (h.locator?.kind !== "epub") return;
        const cfi = h.locator.cfi;
        turn(() => view.goTo(cfi).then(() => {
          if (drawnHighlights.has(cfi)) flash(cfi);
          else toFlash = h.id;
        }));
      },
      unselect() { view.deselect(); },
    };

    (async () => {
      const res = await fetch(ebookFileUrl(book.id));
      if (!res.ok) throw new Error(`the book's file: ${res.status}`);
      const file = await res.blob();
      if (!alive) return;
      const opened = await openEpub(file);
      if (!alive) { opened.destroy(); return; }
      epub = opened;
      await view.open(opened);
      if (!alive) return;
      layOut(view, phoneNow.current);
      turnSooner();
      view.renderer.setStyles(lookCss(lookNow.current));
      viewRef.current = view;
      setRtl(opened.dir === "rtl");
      await view.init({ lastLocation: atPart ?? at ?? null, showTextStart: true });
      if (!alive) return;
      isOpen = true;
      syncHighlights.current();
      on.current.onReady({ toc: epubToc(opened.toc ?? []) });
    })().catch(() => { if (alive) on.current.onFailed(); });

    return () => {
      alive = false;
      findToken++;
      control.current = null;
      syncHighlights.current = () => {};
      for (const timer of flashTimers) clearTimeout(timer);
      viewRef.current = null;
      turner.current = () => undefined;
      listen.abort();
      clearTimeout(selectTimer);
      clearTimeout(findTimer);
      try {
        view.close();
      } catch {
        // never opened
      }
      view.remove();
      epub?.destroy();
    };
  }, [book.id]);

  // the reader's choice of size and colours, and the screen's width, as they change
  useEffect(() => { viewRef.current?.renderer.setStyles(lookCss(look)); }, [look.fontSize, look.theme]);
  useEffect(() => { if (viewRef.current) layOut(viewRef.current, phone); }, [phone]);

  return (
    <>
    <div ref={hostRef} className={`epub-reader theme-${look.theme}`} aria-label={t("books.content")}
      style={{ position: "absolute", inset: 0, background: THEMES[look.theme].background }}>
      <div ref={pagesRef} className="epub-pages" />
      {!phone && (
        <>
          <button type="button" className="epub-turn left" aria-label={rtl ? t("books.nextPage") : t("books.prevPage")} onClick={() => turner.current("left")}>‹</button>
          <button type="button" className="epub-turn right" aria-label={rtl ? t("books.prevPage") : t("books.nextPage")} onClick={() => turner.current("right")}>›</button>
        </>
      )}
    </div>
    {picture && <PictureZoom picture={picture} onClose={() => setPicture(null)} />}
    </>
  );
}
