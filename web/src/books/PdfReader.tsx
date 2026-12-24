import "pdfjs-dist/web/pdf_viewer.css";
import { useEffect, useRef } from "react";
import type { EbookRecord, HighlightRecord } from "@think/shared";
import { api, ebookFileUrl } from "../api/client";
import { articleText, withoutSpaces } from "../highlights/article-anchor";
import { createPainter, rangeAt } from "../highlights/paint";
import { drawFirstPage } from "./pdf-facts";
import { atEnd, pageOffset, pdfFraction, pinchStep, startLocator } from "./pdf-position";
import { openPdf, pdfjsLib, type PDFDocumentProxy } from "./pdfjs";
import { EventBus, FindState, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } from "./pdf-viewer";
import { partOnNextPage, partOnStartPage } from "./pdf-highlights";
import { cleanPdfQuote } from "./quote";
import { selectionSource } from "../shell/ask-launch";
import type { FormatReaderProps, ReaderSelection, TocItem } from "./reader-types";
import { t } from "../i18n";

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
/** a pinch or a zoom stretches the pages at once, and draws them again this long after the last move */
const REDRAW_DELAY_MS = 400;
/** a book without a cover is given one from its first page, a while after that page is drawn (not meanwhile) */
const COVER_DELAY_MS = 1500;
/** a selection is offered once it stops changing */
const SELECT_DELAY_MS = 200;
/** words going on from one page to the next are looked for this many pages on */
const SPAN_PAGES = 2;

interface OutlineNode { title: string; dest: unknown; items?: OutlineNode[] }
const tocOf = (nodes: OutlineNode[]): TocItem[] =>
  nodes.map((n) => ({ label: n.title.replace(/\s+/g, " ").trim() || t("books.noTitle"), target: n.dest ?? null, children: tocOf(n.items ?? []) }));

const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;

/**
 * A PDF in pdf.js's own viewer: pages drawn only around the one in view, a text layer to select and search, the book's
 * own links and outline, and its highlights drawn over the text layer as each page's is drawn. Lazy: the only module
 * that brings in pdf.js's viewer.
 */
/**
 * what is read: a book of the 書庫 (its file, where it was left, whether it has a cover), or a PDF article of 文件
 * (`fileUrl`, where it was left as `progress`; never given a cover)
 */
export type PdfReaderProps = Omit<FormatReaderProps, "book" | "look"> & {
  book: Pick<EbookRecord, "id" | "progress" | "coverFileId"> & { fileUrl?: string };
};

export default function PdfReader({ book, mark, part, highlights, phone, control, events }: PdfReaderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const on = useRef(events);
  on.current = events;
  const highlightsNow = useRef(highlights);
  highlightsNow.current = highlights;
  /** draws the highlights again on every page whose text is drawn (they changed) */
  const redraw = useRef(() => {});
  useEffect(() => redraw.current(), [highlights]);
  // where to open and how to lay it out are read once, as the book opens
  const opening = useRef({ at: !mark && part ? { kind: "pdf" as const, page: part } : startLocator(book, mark?.locator), mark, phone, needsCover: !book.coverFileId && !book.fileUrl });

  useEffect(() => {
    const container = containerRef.current!;
    const viewerDiv = container.firstElementChild as HTMLDivElement;
    const { at, mark: marked, phone: narrow, needsCover } = opening.current;
    const listen = new AbortController();
    const { signal } = listen;
    let alive = true;
    let restored = false;
    let coverTimer: ReturnType<typeof setTimeout> | undefined;

    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: "noopener noreferrer nofollow" });
    const findController = new PDFFindController({ eventBus, linkService });
    const viewer = new PDFViewer({
      container, viewer: viewerDiv, eventBus, linkService, findController,
      // links, never forms; and no scripting manager: a PDF's JavaScript never runs
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
      // a phone's page is edge to edge
      removePageBorders: narrow,
    });
    linkService.setViewer(viewer);

    const pageDiv = (n: number) => viewer.getPageView(n - 1)?.div as HTMLElement | undefined;
    /** the page at the top of the view, and how far down it the view's top is */
    const place = () => {
      const pages = viewer.pagesCount;
      const top = container.scrollTop;
      let n = Math.min(Math.max(viewer.currentPageNumber, 1), pages);
      while (n > 1 && (pageDiv(n)?.offsetTop ?? 0) > top) n--;
      while (n < pages && (pageDiv(n + 1)?.offsetTop ?? Infinity) <= top) n++;
      const div = pageDiv(n);
      return { page: n, offset: div ? round(pageOffset(top, div.offsetTop, div.offsetHeight), 3) : 0 };
    };

    // 問 AI quotes what is selected on the pages as a highlight would have it: the PDF's lines joined
    signal.addEventListener("abort", selectionSource(() => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
      return container.contains(selection.getRangeAt(0).commonAncestorContainer) ? cleanPdfQuote(selection.toString()) || null : null;
    }));

    /** what is selected in the book now, the page it starts on, and where under it to offer sending it */
    const selected = (): ReaderSelection | null => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
      const range = selection.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) return null;
      const quote = cleanPdfQuote(selection.toString());
      const first = [...range.getClientRects()].find((r) => r.width > 0 && r.height > 0);
      const box = range.getBoundingClientRect();
      const view = container.getBoundingClientRect();
      // scrolled out of sight: nothing to offer until it is back
      if (!quote || !first || box.bottom < view.top || box.top > view.bottom) return null;
      const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      const pageEl = start?.closest<HTMLElement>(".page[data-page-number]")
        ?? [...container.querySelectorAll<HTMLElement>(".page[data-page-number]")].find((p) => {
          const r = p.getBoundingClientRect();
          return r.top <= first.top && first.top < r.bottom;
        });
      if (!pageEl) return null;
      const page = Number(pageEl.dataset.pageNumber);
      const pageBox = pageEl.getBoundingClientRect();
      const offset = round(pageOffset(first.top, pageBox.top, pageBox.height), 3);
      return {
        quote,
        locator: { kind: "pdf", page, ...(offset > 0 ? { offset } : {}) },
        where: `p.${page}`,
        button: {
          top: Math.min(box.bottom + 8, view.bottom - 44),
          left: Math.min(Math.max(box.left + box.width / 2, view.left + 64), view.right - 64),
        },
      };
    };
    let selectTimer: ReturnType<typeof setTimeout> | undefined;
    const selectionMoved = () => {
      clearTimeout(selectTimer);
      selectTimer = setTimeout(() => { if (alive) on.current.onSelect(selected()); }, SELECT_DELAY_MS);
    };
    document.addEventListener("selectionchange", selectionMoved, { signal });
    // the offer sits where the selection is on the screen: hidden while the book scrolls, then placed again
    container.addEventListener("scroll", () => { on.current.onSelect(null); selectionMoved(); }, { signal, passive: true });

    let pdf: PDFDocumentProxy | null = null;

    // the book's highlights, drawn over each page's text layer once it is drawn (and again as it is drawn again): a
    // part a page, keyed "<highlight id>@<page>"
    const painter = createPainter();
    const drawn = new Map<string, { id: string; page: number; ranges: Range[] }>();
    /** a highlight to show once it is drawn: one asked for (a mention opened the book at it), or gone to from the list */
    let toFlash: string | null = marked?.id ?? null;
    const textLayerOf = (n: number) => {
      const div = pageDiv(n)?.querySelector<HTMLElement>(".textLayer");
      return div?.firstChild ? articleText(div) : null;
    };
    /** a page's text, spaces taken out: its text layer's when drawn, else pdf.js's (the same runs) */
    const pageTexts = new Map<number, Promise<string>>();
    const textOf = (n: number): Promise<string> => {
      const drawnText = textLayerOf(n);
      if (drawnText) return Promise.resolve(drawnText.text);
      let text = pageTexts.get(n);
      if (!text) {
        text = pdf
          ? pdf.getPage(n)
            .then((p) => p.getTextContent({ includeMarkedContent: true, disableNormalization: true }))
            .then((c) => withoutSpaces(c.items.map((i) => ("str" in i ? i.str : "")).join("")))
          : Promise.resolve("");
        pageTexts.set(n, text);
      }
      return text;
    };
    const flashIfDrawn = () => {
      if (!toFlash) return;
      const ranges = [...drawn.values()].filter((d) => d.id === toFlash).flatMap((d) => d.ranges);
      if (ranges.length === 0 || !ranges.every((r) => r.startContainer.isConnected)) return;
      toFlash = null;
      painter.flash(ranges);
    };
    const drawPart = (h: HighlightRecord, n: number, range: Range) => {
      const key = `${h.id}@${n}`;
      painter.set(key, h.color, [range]);
      drawn.set(key, { id: h.id, page: n, ranges: [range] });
    };
    const drawPage = (n: number) => {
      for (const [key, d] of drawn) if (d.page === n) { painter.remove(key); drawn.delete(key); }
      // (a page's text is read only for highlights on it, or going on to it)
      const near = highlightsNow.current.some((h) => h.locator?.kind === "pdf" && h.locator.page <= n && n - h.locator.page <= SPAN_PAGES);
      if (!near) return;
      const page = textLayerOf(n);
      if (!page) return;
      for (const h of highlightsNow.current) {
        if (h.locator?.kind !== "pdf") continue;
        const from = h.locator.page;
        if (from === n) {
          const part = partOnStartPage(page.text, h.quote, h.locator.offset ?? 0);
          if (part) drawPart(h, n, page.range(part.start, part.end));
        } else if (from < n && n - from <= SPAN_PAGES) {
          // words going on from a page before: what is left of them after the pages between
          void (async () => {
            let part = partOnStartPage(await textOf(from), h.quote, h.locator?.kind === "pdf" ? h.locator.offset ?? 0 : 0);
            for (let k = from + 1; k < n && part?.rest; k++) part = partOnNextPage(await textOf(k), part.rest);
            if (!alive || !part?.rest) return;
            const now = textLayerOf(n);
            const still = highlightsNow.current.find((x) => x.id === h.id);
            const rest = now && still && partOnNextPage(now.text, part.rest);
            if (rest) {
              drawPart(still, n, now.range(rest.start, rest.end));
              flashIfDrawn();
            }
          })().catch(() => undefined);
        }
      }
      flashIfDrawn();
    };
    const drawnPages = () => [...container.querySelectorAll<HTMLElement>(".page[data-page-number]")]
      .filter((p) => p.querySelector(".textLayer")?.firstChild).map((p) => Number(p.dataset.pageNumber));
    redraw.current = () => { for (const n of drawnPages()) drawPage(n); };
    eventBus.on("textlayerrendered", ({ pageNumber }: { pageNumber: number }) => drawPage(pageNumber));
    // streamed whole (a book at most 5MB, a PDF article 50MB; cached for good), while the parts the first pages need are asked for by range:
    // a PDF whose pages are spread through the file (a flat page tree) is not read one small range after another
    const task = openPdf({ url: book.fileUrl ?? ebookFileUrl(book.id) });
    task.promise.then((doc) => {
      if (!alive) return;
      pdf = doc;
      viewer.setDocument(doc);
      linkService.setDocument(doc, null);
      doc.getOutline().then(
        (outline) => { if (alive) on.current.onReady({ toc: tocOf((outline ?? []) as OutlineNode[]), pages: doc.numPages }); },
        () => { if (alive) on.current.onReady({ toc: [], pages: doc.numPages }); },
      );
    }, () => { if (alive) on.current.onFailed(); });

    eventBus.on("pagesinit", () => {
      viewer.currentScaleValue = narrow ? "page-width" : "auto";
      // straight to the place, the page's own margin included (pdf.js's page navigation would cut it off)
      const div = pageDiv(Math.min(at.page, viewer.pagesCount));
      if (div) container.scrollTop = div.offsetTop + (at.offset ?? 0) * div.offsetHeight;
      restored = true;
      container.focus({ preventScroll: true });
    });
    const passagePage = marked?.locator.kind === "pdf" ? marked.locator.page : undefined;
    eventBus.on("updateviewarea", () => {
      if (!restored) return;
      const { page, offset } = place();
      const pages = viewer.pagesCount;
      const end = atEnd(container.scrollTop, container.clientHeight, container.scrollHeight);
      on.current.onLocation({
        locator: { kind: "pdf", page, ...(offset > 0 ? { offset } : {}) },
        fraction: end ? 1 : round(pdfFraction(page, offset, pages), 4),
        page: viewer.currentPageNumber,
        pages,
        ...(passagePage !== undefined ? { atHighlight: page === passagePage } : {}),
      });
    });
    eventBus.on("scalechanging", ({ scale }: { scale: number }) => on.current.onScale?.(Math.round(scale * 100)));
    eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
      on.current.onFind({ current: matchesCount.current, total: matchesCount.total, searching: false });
    });
    eventBus.on("updatefindcontrolstate", ({ state, matchesCount }: { state: number; matchesCount: { current: number; total: number } }) => {
      on.current.onFind({ current: matchesCount.current, total: matchesCount.total, searching: state === FindState.PENDING });
    });
    eventBus.on("pagerendered", ({ pageNumber }: { pageNumber: number }) => {
      if (pageNumber !== 1 || !needsCover || coverTimer !== undefined) return;
      coverTimer = setTimeout(() => {
        if (!alive || !pdf) return;
        drawFirstPage(pdf).then((image) => (alive && image ? api.setEbookCover(book.id, image) : undefined)).catch(() => {
          // the shelf keeps its coloured cover; the next opening tries again
        });
      }, COVER_DELAY_MS);
    });

    // a window or column of another width: a fitted page fits again
    let fitting = 0;
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(fitting);
      fitting = requestAnimationFrame(() => {
        const value = viewer.currentScaleValue;
        if (viewer.pdfDocument && (value === "auto" || value === "page-width" || value === "page-fit")) viewer.currentScaleValue = value;
      });
    });
    resized.observe(container);

    // a pinch, as pdf.js's own viewer does it: the pages are stretched as the fingers move, drawn sharp once they stop
    let pinch: { distance: number; carry: number } | null = null;
    const distance = (touches: TouchList) => Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY);
    /** pdf.js measures a zoom's origin from the container's offset, not the window */
    const origin = (x: number, y: number): [number, number] => {
      const box = container.getBoundingClientRect();
      return [x - box.left + container.offsetLeft, y - box.top + container.offsetTop];
    };
    const zoomBy = (factor: number, at: [number, number], carried: number) => {
      const step = pinchStep(viewer.currentScale, carried, factor, MIN_SCALE, MAX_SCALE);
      if (step.factor !== null) viewer.updateScale({ scaleFactor: step.factor, origin: at, drawingDelay: REDRAW_DELAY_MS });
      return step.carry;
    };
    container.addEventListener("touchstart", (e) => {
      pinch = e.touches.length === 2 ? { distance: distance(e.touches), carry: 1 } : null;
    }, { signal, passive: true });
    container.addEventListener("touchmove", (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const now = distance(e.touches);
      if (pinch.distance > 0 && now > 0) {
        const [a, b] = [e.touches[0]!, e.touches[1]!];
        pinch.carry = zoomBy(now / pinch.distance, origin((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2), pinch.carry);
      }
      pinch.distance = now;
    }, { signal, passive: false });
    container.addEventListener("touchend", (e) => { if (e.touches.length < 2) pinch = null; }, { signal, passive: true });
    // a trackpad's pinch (and ctrl + wheel) zooms the book, not the whole site
    let wheelCarry = 1;
    container.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      wheelCarry = zoomBy(Math.exp(-e.deltaY / 100), origin(e.clientX, e.clientY), wheelCarry);
    }, { signal, passive: false });

    // a tap on a highlight offers what can be done with it; one in the middle of a page, not on a link and not ending
    // a selection, shows or hides the bar (a phone)
    container.addEventListener("click", (e) => {
      if ((e.target as Element).closest("a, button, input, textarea, select")) return;
      if (!(document.getSelection()?.isCollapsed ?? true)) return;
      const box = container.getBoundingClientRect();
      const hit = rangeAt([...drawn.values()].map((d) => [d.id, d.ranges] as [string, Range[]]), e.clientX, e.clientY);
      if (hit) {
        on.current.onHighlight?.(hit.id, { top: Math.min(hit.rect.bottom + 8, box.bottom - 44), left: e.clientX });
        return;
      }
      const x = (e.clientX - box.left) / box.width;
      if (x > 1 / 3 && x < 2 / 3) on.current.onTap();
    }, { signal });

    control.current = {
      goTo(item) {
        if (item.target) void linkService.goToDestination(item.target as string | unknown[]);
      },
      find(query, { again, previous }) {
        eventBus.dispatch("find", {
          source: null, type: again ? "again" : "", query, caseSensitive: false, entireWord: false,
          highlightAll: true, findPrevious: previous, matchDiacritics: false,
        });
      },
      closeFind() { eventBus.dispatch("findbarclose", { source: null }); },
      goToPage(page) {
        if (viewer.pagesCount) viewer.currentPageNumber = Math.min(Math.max(Math.round(page), 1), viewer.pagesCount);
      },
      zoom(steps) {
        const scale = viewer.currentScale;
        if ((steps > 0 && scale >= MAX_SCALE) || (steps < 0 && scale <= MIN_SCALE)) return;
        viewer.updateScale({ steps, drawingDelay: REDRAW_DELAY_MS });
      },
      scrollBy(dy) { container.scrollTop += dy; },
      show(h) {
        if (h.locator?.kind !== "pdf") return;
        const div = pageDiv(Math.min(h.locator.page, viewer.pagesCount));
        // its first line a third of the way down the view
        if (div) container.scrollTop = div.offsetTop + (h.locator.offset ?? 0) * div.offsetHeight - container.clientHeight / 3;
        toFlash = h.id;
        flashIfDrawn();
      },
      unselect() { document.getSelection()?.removeAllRanges(); },
    };

    return () => {
      alive = false;
      control.current = null;
      redraw.current = () => {};
      painter.clear();
      listen.abort();
      resized.disconnect();
      cancelAnimationFrame(fitting);
      clearTimeout(coverTimer);
      clearTimeout(selectTimer);
      viewer.setDocument(null as unknown as PDFDocumentProxy);
      void task.destroy();
    };
  }, [book.id, book.fileUrl]);

  // pdf.js's viewer wants its container absolutely placed, before its own stylesheet may have arrived
  return (
    <div ref={containerRef} className="pdf-container" tabIndex={0} aria-label={t("books.content")}
      style={{ position: "absolute", inset: 0, overflow: "auto" }}>
      <div className="pdfViewer" />
    </div>
  );
}
