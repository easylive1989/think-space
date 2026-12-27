import { useGoneMedia } from "./gone-media";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useLocation } from "wouter";
import { createPortal } from "react-dom";
import { isBoardEmbedId } from "@think/shared";
import type { ArticleRecord, HighlightColor, HighlightInput, HighlightItem } from "@think/shared";
import { mentionIds, renderMarkdown, type CodeHighlighter } from "../cards/markdown";
import { useMathRenderer } from "../cards/use-math";
import { summaryView } from "../cards/mention-view";
import { highlightQuotes } from "../cards/highlight-quote";
import { mentionResolver, useMentionSummaries } from "../cards/mention-resolver";
import { anchorQuote, articleLocator, articleText } from "../highlights/article-anchor";
import { HighlightMenu } from "../highlights/HighlightMenu";
import { createPainter, rangeAt } from "../highlights/paint";
import { clipQuote, highlightFailure, type DocHighlights } from "../highlights/use-doc-highlights";
import type { SpacePanelHandle } from "../space-panel/use-space-panel";
import { Chevron, ExternalIcon } from "./icons";
import { rememberVideoFolded, SHORT_SCREEN, videoFolded } from "./video-fold";
import { articleVideo, followBy, lineAt, transcriptLines, withoutVideoImage, type TranscriptLine } from "./article-video";
import { ClipNoteBar } from "./ClipNoteBar";
import { ArticleVideo, type MediaControl } from "./ArticleVideo";
import { ArticleAudio } from "./ArticleAudio";
import { BoardEmbed } from "./BoardEmbed";
import { ArticleGists } from "./ArticleGists";
import { SendQuoteDialog } from "./SendQuoteDialog";
import { articlePictureAt } from "./article-picture";
import type { BookPicture } from "../books/epub-picture";
import { clockOf, createPlayedSaver } from "./played";
import { api } from "../api/client";
import { playedTo } from "../shell/seen";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";

/** a picture opened large: the e-book's (ADR 0011), loaded only once a picture is clicked */
const PictureZoom = lazy(() => import("../books/PictureZoom").then((m) => ({ default: m.PictureZoom })));

/** a fenced code block (```python…); the highlighter is loaded only for an article that has one */
const HAS_CODE_BLOCK = /^ {0,3}(?:`{3,}|~{3,})/m;
let highlighter: CodeHighlighter | undefined;
let loading: Promise<CodeHighlighter> | undefined;
const loadHighlighter = () => (loading ??= import("./code-highlight").then((m) => (highlighter = m.highlightCode)));

/** colors the article's code blocks by their language, once the highlighter has come (plain until then, or if it fails) */
function useCodeHighlighter(body: string): CodeHighlighter | undefined {
  const wanted = HAS_CODE_BLOCK.test(body);
  const [loaded, setLoaded] = useState<CodeHighlighter | undefined>(() => highlighter);
  useEffect(() => {
    if (!wanted || loaded) return;
    let live = true;
    loadHighlighter().then((h) => { if (live) setLoaded(() => h); }, () => {});
    return () => { live = false; };
  }, [wanted, loaded]);
  return wanted ? loaded : undefined;
}

/**
 * the text selected inside `within`, its range, and where it ends on screen, or null. Settles a moment after the
 * selection does, so a tap on the menu it shows lands before a selection the tap clears takes the menu away
 */
function useSelectedText(within: RefObject<HTMLElement | null>) {
  const [selected, setSelected] = useState<{ text: string; range: Range; top: number; left: number } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      const sel = document.getSelection();
      const root = within.current;
      const text = sel && !sel.isCollapsed ? sel.toString().trim() : "";
      if (!sel || !root || !text || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return setSelected(null);
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      setSelected({ text, range: range.cloneRange(), top: rect.bottom + 8, left: rect.left + rect.width / 2 });
    };
    const onChange = () => { clearTimeout(timer); timer = setTimeout(read, 200); };
    // the button sits where the selection was on screen: hidden while the page scrolls, then placed again
    const onScroll = () => { setSelected(null); onChange(); };
    document.addEventListener("selectionchange", onChange);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", onChange);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [within]);
  // the words were highlighted: the menu goes at once, not once the selection settles
  const clear = () => setSelected(null);
  return [selected, clear] as const;
}

const dateTime = (ms: number) => formatTime(ms, { dateStyle: "medium", timeStyle: "short" });

/** the site a web article came from, without "www." */
function siteOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** what the reading area asks of an article being read */
export interface ArticleControl {
  /** goes to a highlight drawn in it, and shows which it is; false when it is not drawn (its words are gone) */
  show(id: string): boolean;
  /** a PDF article: goes to the entry of its outline the side column lists at `index` */
  heading?(index: number): void;
}

/** an inbox article's: none drawn, none made */
const NO_HIGHLIGHTS: DocHighlights = {
  items: [], notice: null, dismiss() {}, say() {}, add() {}, recolor() {}, remove() {}, refresh() {},
  create: () => Promise.reject(new Error("no highlights here")),
};

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * An article as read: static HTML (like a card that is not being edited), mentions under their current names, and its
 * highlights drawn over its words (found again by their words and the text around them, after edits). Selected text
 * is highlighted in a colour, or sent to a space; a highlight tapped changes colour, goes to a space, or is deleted.
 */
export function ArticleView({ article, mentionedBy, highlights = NO_HIGHLIGHTS, inbox = false, at, control, lead, onMention, onShowBacklinks, onQuoted, onLost, onShown, toPanel }: {
  article: ArticleRecord;
  /** how many places mention it; absent until known */
  mentionedBy?: number;
  /** the article's highlights */
  highlights?: DocHighlights;
  /** an article still in the inbox (only read there): no highlights drawn or made until it is kept in 文件 */
  inbox?: boolean;
  /** a highlight to go to as it opens (?at=, from a highlight card's mention) */
  at?: string | null;
  control?: { current: ArticleControl | null };
  /** shown under its title, over its video and text: the summary (摘要), or AI 簡介 */
  lead?: ReactNode;
  onMention(id: string): void;
  /** shows what mentions it, in the side panel */
  onShowBacklinks?(): void;
  /** a highlight was put into a space (the space now mentions this article) */
  onQuoted?(): void;
  /** the highlights whose words it no longer has (原文已改) */
  onLost?(ids: ReadonlySet<string>): void;
  /** the highlight asked for by `at` was gone to (or cannot be) */
  onShown?(): void;
  /** 送到 space straight into the space beside the article, when one is open there */
  toPanel?: Pick<SpacePanelHandle, "sendToPanel" | "panelTakes">;
}) {
  const [, navigate] = useLocation();
  const text = article;
  const highlightable = !inbox;
  const ids = useMemo(() => mentionIds(text.body), [text.body]);
  const summaries = useMentionSummaries(ids, mentionResolver);
  // a video saved from YouTube plays in place of its image (which shows nothing), its transcript following it
  const video = useMemo(() => articleVideo(article.sourceUrl), [article.sourceUrl]);
  // a podcast episode plays its audio, its transcript following it the same way
  const audio = video ? undefined : article.audioUrl;
  const media = video !== null || audio !== undefined;
  const code = useCodeHighlighter(text.body);
  const math = useMathRenderer(text.body);
  const html = useMemo(() => {
    // a highlight mentioned alone in its paragraph reads as a quote of it (文章裡的畫線引用)
    const page = highlightQuotes(renderMarkdown(text.body, summaryView(summaries, ""), code, math), summaries);
    return video ? withoutVideoImage(page, video.videoId) : page;
  }, [text.body, summaries, video, code, math]);

  const body = useRef<HTMLDivElement>(null);
  // an image deleted for good (an old version restored) is said so, not drawn broken
  useGoneMedia(body, html);
  const [selected, clearSelected] = useSelectedText(body);
  // the boards embedded in it (`> [!BOARD] [[id|]]`): drawn into their places each time the page is; one opened
  // stays open (by its place in the article) as the page is drawn again
  const [boards, setBoards] = useState<{ el: HTMLElement; id: string; key: string }[]>([]);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    const places = body.current ? [...body.current.querySelectorAll<HTMLElement>(".board-embed[data-board-embed]")] : [];
    setBoards(places.flatMap((el, i) => {
      const id = el.dataset.boardEmbed;
      return isBoardEmbedId(id) ? [{ el, id, key: `${i}:${id}` }] : [];
    }));
  }, [html]);
  useEffect(() => setOpened(new Set()), [article.id]);
  const [quoting, setQuoting] = useState<{ quote: string; highlight: HighlightItem | ((color: HighlightColor) => Promise<HighlightItem>) } | null>(null);
  const [tapped, setTapped] = useState<{ id: string; at: { top: number; left: number } } | null>(null);
  /** a picture of the article, opened large */
  const [picture, setPicture] = useState<BookPicture | null>(null);
  /** 送到…: the dialog asks where */
  const send = (q: NonNullable<typeof quoting>) => setQuoting(q);
  /** 放進白板 or 放進文章: into the board or article beside the article, when what is there can take it */
  const takes = toPanel?.panelTakes() ?? null;
  const put = (q: NonNullable<typeof quoting>) => {
    const sending = toPanel?.sendToPanel(q.highlight) ?? null;
    if (!sending) { setQuoting(q); return; }
    if (typeof q.highlight === "function") unselect();
    sending.then(
      (item) => { if (item) { highlights.refresh(item.highlight.id); onQuoted?.(); } },
      (err) => highlights.say(highlightFailure(err, t(takes === "article" ? "reader.notPutInArticle" : "reader.notSent"))),
    );
  };

  // its highlights, drawn where their words are now; drawn again as the page is (mentions renamed, the article saved)
  const painter = useMemo(() => createPainter(), []);
  useEffect(() => () => painter.clear(), [painter]);
  const drawn = useRef(new Map<string, Range[]>());
  const lost = useRef<ReadonlySet<string>>(new Set());
  const items = Array.isArray(highlights.items) ? highlights.items : null;
  useLayoutEffect(() => {
    const root = body.current;
    painter.clear();
    drawn.current = new Map();
    if (!root || !items || !highlightable) return;
    const here = items.flatMap(({ highlight: h }) => (h.locator?.kind === "article" && h.doc?.id === article.id ? [{ h, locator: h.locator }] : []));
    // (its text is read only when it has highlights to find in it)
    const text = here.length > 0 ? articleText(root) : null;
    const missing = new Set<string>();
    if (text) for (const { h, locator } of here) {
      const span = anchorQuote(text.text, h.quote, locator);
      if (!span) { missing.add(h.id); continue; }
      const range = text.range(span.start, span.end);
      drawn.current.set(h.id, [range]);
      painter.set(h.id, h.color, [range]);
    }
    if (!sameSet(missing, lost.current)) {
      lost.current = missing;
      onLost?.(missing);
    }
  }, [html, items, article.id, highlightable]);

  // the transcript's lines: their times can be clicked, and the one being spoken is marked as the video plays
  const mediaControl = useRef<MediaControl | null>(null);
  const lines = useRef<TranscriptLine[]>([]);
  const speaking = useRef(-1);
  useLayoutEffect(() => {
    lines.current = media && body.current ? transcriptLines(body.current) : [];
    speaking.current = -1;
    for (const l of lines.current) l.time.classList.add("transcript-time");
  }, [html, media]);
  const dock = useRef<HTMLDivElement>(null);
  // the reader scrolling to read on: the transcript is left where they put it, for a while
  const readerScrolled = useRef(0);
  useEffect(() => {
    const page = dock.current?.closest(".reader-main");
    if (!page) return;
    const scrolled = () => { readerScrolled.current = Date.now(); };
    const keys = (e: Event) => { if (!(e.target as Element | null)?.closest?.("input, textarea, [contenteditable]")) scrolled(); };
    page.addEventListener("wheel", scrolled, { passive: true });
    page.addEventListener("touchmove", scrolled, { passive: true });
    page.addEventListener("keydown", keys);
    return () => {
      page.removeEventListener("wheel", scrolled);
      page.removeEventListener("touchmove", scrolled);
      page.removeEventListener("keydown", keys);
    };
  }, [media]);
  const follow = (line: HTMLElement) => {
    const page = dock.current?.closest<HTMLElement>(".reader-main");
    if (!page || Date.now() - readerScrolled.current < 5000) return;
    const by = followBy(line.getBoundingClientRect(),
      { top: dock.current!.getBoundingClientRect().bottom, bottom: page.getBoundingClientRect().bottom });
    if (by) page.scrollBy({ top: by, behavior: "smooth" });
  };
  // where it was stopped: on from there, on any device, until it is played again (or from the start)
  const played = useMemo(() => createPlayedSaver((s, keepalive) => api.recordPlayed(article.id, s, { keepalive })), [article.id]);
  const [resumeAt, setResumeAt] = useState(article.playedTo ?? 0);
  const [started, setStarted] = useState(false);
  // the video folded away, to read only the transcript: it plays on out of sight, the bar saying where it is
  // a short screen (a phone held sideways) starts folded, or the video leaves no room for the transcript; not remembered
  const [folded, setFolded] = useState(() => videoFolded(localStorage) || window.matchMedia?.(SHORT_SCREEN).matches === true);
  const [foldedAt, setFoldedAt] = useState(0);
  const lastTime = useRef(0);
  const fold = (on: boolean) => {
    setFolded(on);
    setFoldedAt(Math.floor(lastTime.current));
    rememberVideoFolded(localStorage, on);
  };
  useEffect(() => {
    setResumeAt(article.playedTo ?? 0);
    setStarted(false);
  }, [article.id]);
  useEffect(() => {
    if (!media) return;
    const away = () => { if (document.visibilityState === "hidden") played.flush(true); };
    const leave = () => played.flush(true);
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("pagehide", leave);
      played.flush(true);
    };
  }, [played, media]);
  const fromStart = () => {
    setResumeAt(0);
    mediaControl.current?.seek(0);
  };

  const onTime = (seconds: number, duration?: number) => {
    if (!started) setStarted(true);
    played.record(seconds, duration);
    playedTo(article.id, seconds, duration);
    lastTime.current = seconds;
    // only while folded: no need to draw the page again every second otherwise
    if (folded) setFoldedAt(Math.floor(seconds));
    const now = lineAt(lines.current, seconds);
    if (now === speaking.current) return;
    lines.current[speaking.current]?.line.classList.remove("transcript-now");
    const line = lines.current[now]?.line;
    line?.classList.add("transcript-now");
    speaking.current = now;
    if (line) follow(line);
  };

  const show = (id: string) => {
    const range = drawn.current.get(id)?.[0];
    if (!range) return false;
    const node = range.startContainer;
    (node instanceof Element ? node : node.parentElement)?.scrollIntoView({ block: "center" });
    painter.flash([range]);
    return true;
  };
  if (control) control.current = { show };
  // the highlight asked for, once they are known: gone to, or not there
  useEffect(() => {
    if (!at || !items || !highlightable) return;
    show(at);
    onShown?.();
  }, [at, items !== null, highlightable]);

  const unselect = () => {
    document.getSelection()?.removeAllRanges();
    clearSelected();
  };
  /**
   * the selection as a highlight, where it is in the article. The words kept as selected may be gone, the article
   * drawn again since (a mention in it looked up), and the range kept moved to where they were (a range follows the
   * page): then the same words selected now, if they still are; else none.
   */
  const highlightOf = (s: NonNullable<typeof selected>, color: HighlightColor): HighlightInput | null => {
    const quote = clipQuote(s.text);
    const root = body.current;
    const holds = (r: Range) => r.toString().trim() === s.text;
    const now = document.getSelection();
    const range = holds(s.range) ? s.range : now && now.rangeCount > 0 && holds(now.getRangeAt(0)) ? now.getRangeAt(0) : null;
    const locator = root && range && articleLocator(root, range, quote);
    return locator ? { quote, color, doc: { kind: "article", id: article.id }, locator } : null;
  };
  const LOST = t("reader.notDrawn");
  const highlightSelected = (s: NonNullable<typeof selected>, color: HighlightColor) => {
    const input = highlightOf(s, color);
    if (input) highlights.add(input);
    else highlights.say(LOST);
    unselect();
  };
  const sendSelected = (s: NonNullable<typeof selected>, to: typeof send) => {
    const input = highlightOf(s, "yellow");
    if (!input) {
      highlights.say(LOST);
      unselect();
      return;
    }
    to({ quote: s.text, highlight: (color) => highlights.create({ ...input, color }) });
  };

  const onClick = (e: MouseEvent) => {
    const time = (e.target as HTMLElement).closest(".transcript-time");
    const line = time && lines.current.find((l) => l.time === time);
    if (line && (document.getSelection()?.isCollapsed ?? true)) { mediaControl.current?.seek(line.start); return; }
    const link = (e.target as HTMLElement).closest("a.mention") as HTMLElement | null;
    if (link?.dataset.mention) { e.preventDefault(); onMention(link.dataset.mention); return; }
    const anchor = (e.target as HTMLElement).closest("a[href]") as HTMLAnchorElement | null;
    if (anchor) {
      // a link to the site's own page (as the reviews written before 2026-12-25 have to inbox articles) opens here, as the site's own links do
      const href = anchor.getAttribute("href") ?? "";
      if (href.startsWith("/") && !href.startsWith("//") && !anchor.target && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        navigate(href);
      }
      return;
    }
    if (!(document.getSelection()?.isCollapsed ?? true)) return;
    // a picture opens large (one that is a link was followed above)
    const shownLarge = articlePictureAt(e.target);
    if (shownLarge) { setPicture(shownLarge); return; }
    const hit = rangeAt(drawn.current, e.clientX, e.clientY);
    setTapped(hit ? { id: hit.id, at: { top: hit.rect.bottom + 8, left: e.clientX } } : null);
  };
  const tappedItem = tapped && items?.find((i) => i.highlight.id === tapped.id);

  const resume = !started && resumeAt > 0 && (
    <p className="article-media-resume muted">
      {t("reader.resumeAt", { time: clockOf(resumeAt) })}<button type="button" className="link" onClick={fromStart}>{t("reader.fromStart")}</button>
    </p>
  );

  return (
    <article className="article-read">
      <h1 className="article-title" data-grown="" tabIndex={-1}>{text.title}</h1>
      <p className="article-meta muted">
        {article.sourceUrl
          ? <span>{article.audioUrl ? "Podcast" : t("reader.webArticle")} · <a href={article.sourceUrl} target="_blank" rel="noreferrer noopener" title={t("reader.openOriginal")}>
            {siteOf(article.sourceUrl)}<ExternalIcon /></a></span>
          : <span>{t("reader.note")}</span>}
        <span>{t("reader.updatedAt", { time: dateTime(article.updatedAt) })}</span>
        {mentionedBy === 0 && <span>{t("reader.notMentioned")}</span>}
        {!!mentionedBy && <button type="button" className="link" onClick={onShowBacklinks}>{t("reader.mentionedByN", { n: mentionedBy })}</button>}
      </p>
      <ClipNoteBar article={article} />
      {lead}
      {video && text.body.trim() !== "" &&
        // stays at the top of the page as the transcript under it is read
        <div ref={dock} className={folded ? "article-video-dock folded" : "article-video-dock"}>
          <ArticleVideo videoId={video.videoId} title={article.title} control={mediaControl} resumeAt={resumeAt} onTime={onTime} onStop={() => played.flush()} />
          <div className="article-video-bar">
            {folded && <span className="muted">{started ? t("reader.youtubeAt", { time: clockOf(foldedAt) }) : t("reader.youtube")}</span>}
            <button type="button" className="link article-video-fold" aria-expanded={!folded} onClick={() => fold(!folded)}>
              <Chevron open={!folded} />{folded ? t("reader.showVideo") : t("reader.foldVideo")}
            </button>
          </div>
          {!folded && resume}
        </div>}
      {audio &&
        <div ref={dock} className="article-video-dock">
          <ArticleAudio src={audio} title={article.title} podcast={article.sourceUrl ? siteOf(article.sourceUrl) : ""} control={mediaControl}
            resumeAt={resumeAt} onTime={onTime} onStop={() => played.flush()} />
          {resume}
        </div>}
      {text.body.trim() === ""
        ? <p className="muted">{inbox ? t("reader.empty") : t("reader.emptyEdit")}</p>
        : <div ref={body} className="article-body" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />}
      {text.body.trim() !== "" && <ArticleGists body={body} html={html} sections={article.briefSections?.sections} />}
      {boards.map((b) => createPortal(
        <BoardEmbed spaceId={b.id} summary={summaries.get(b.id)} expanded={opened.has(b.key)} onOpen={onMention}
          onExpand={(on) => setOpened((now) => { const next = new Set(now); if (on) next.add(b.key); else next.delete(b.key); return next; })} />,
        b.el, b.key,
      ))}
      {selected && !quoting && highlightable && (
        <HighlightMenu at={selected}
          onColor={(color) => highlightSelected(selected, color)}
          onSend={() => sendSelected(selected, send)}
          {...(takes ? { put: takes, onPut: () => sendSelected(selected, put) } : {})} />
      )}
      {tapped && tappedItem && !selected && !quoting && (
        <HighlightMenu at={tapped.at} color={tappedItem.highlight.color} onClose={() => setTapped(null)}
          onColor={(color) => { highlights.recolor(tappedItem, color); setTapped(null); }}
          onSend={() => { send({ quote: tappedItem.highlight.quote, highlight: tappedItem }); setTapped(null); }}
          {...(takes ? { put: takes, onPut: () => { put({ quote: tappedItem.highlight.quote, highlight: tappedItem }); setTapped(null); } } : {})}
          onDelete={() => { highlights.remove(tappedItem); setTapped(null); }} />
      )}
      {picture && <Suspense fallback={null}><PictureZoom picture={picture} label={t("reader.picture")} onClose={() => setPicture(null)} /></Suspense>}
      {quoting && (
        <SendQuoteDialog quote={quoting.quote} highlight={quoting.highlight} onClose={() => setQuoting(null)}
          onSent={(item) => {
            if (typeof quoting.highlight === "function") unselect();
            highlights.refresh(item.highlight.id);
            onQuoted?.();
          }} />
      )}
    </article>
  );
}
