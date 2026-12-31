import { Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocation } from "wouter";
import { LoadErrorBoundary } from "../LoadErrorBoundary";
import { lazyWithReload } from "../lazy-with-reload";
import { AskMascot } from "../ai/AskMascot";
import { t } from "../i18n";
import type { Here } from "../ask/here";
import { ReviewInvite } from "./ReviewInvite";
import { askAnswered, awayFrom, closeAsk, dockedPanels, openAsk, pageSelection, toggleAsk, useAskLaunch, watchDocks, type DockedAway } from "./ask-launch";

// the dialog is its own chunk: no page downloads it before the button is pressed
const AskPage = lazyWithReload(() => import("../ask/AskPage").then((m) => ({ default: m.AskPage })));

/** what the page shows, to offer it to the question (an article of 文件 or the inbox, a board, a book) */
export function hereOf(path: string): Here | null {
  const inbox = /^\/inbox\/read\/([^/]+)$/.exec(path);
  if (inbox) return { id: decodeURIComponent(inbox[1]!), inbox: true };
  const m = /^\/(read|s|books)\/([^/]+)$/.exec(path);
  if (!m || m[2] === "listed") return null;
  return m[1] === "books" ? { id: decodeURIComponent(m[2]!) } : { id: decodeURIComponent(m[2]!), lends: true };
}

/** where the button keeps clear of a page's own controls in the corner */
function placeOf(path: string): string {
  if (path.startsWith("/s/")) return " on-board";
  if (path.startsWith("/books/") && !path.startsWith("/books/listed/")) return " on-book";
  return "";
}

/**
 * 問 AI's floating button, at the bottom right of every page of the owner's (not the trial's), and its dialog: opened
 * by the button or ⌘/Ctrl+J, loaded the first time, then kept, so an answer goes on while it is closed.
 */
/** how far the button moves for the panels docked at the right, measured again as they come, go and change size */
function useDockedAway(): DockedAway {
  const [away, setAway] = useState<DockedAway>(0);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setAway(awayFrom(dockedPanels().map((d) => d.getBoundingClientRect()), window.innerWidth, window.innerHeight)));
    };
    const sizes = new ResizeObserver(measure);
    const watch = () => { sizes.disconnect(); for (const d of dockedPanels()) sizes.observe(d); measure(); };
    const stop = watchDocks(watch);
    window.addEventListener("resize", measure);
    watch();
    return () => { stop(); sizes.disconnect(); window.removeEventListener("resize", measure); cancelAnimationFrame(frame); };
  }, []);
  return away;
}

export function AskLauncher() {
  const launch = useAskLaunch();
  const [path] = useLocation();
  const [loaded, setLoaded] = useState(false);
  const away = useDockedAway();
  const awayClass = away === "hidden" ? " docked-away" : "";
  const shift = typeof away === "number" && away > 0 ? ({ "--ask-fab-shift": `${away}px` } as CSSProperties) : undefined;
  // what was selected as the button was pressed: the press may take the selection away before the click
  const pressed = useRef<string | null | undefined>(undefined);
  useEffect(() => { if (launch.open) setLoaded(true); }, [launch.open]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "j") { e.preventDefault(); toggleAsk(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <>
      <button type="button" className={`ask-fab${placeOf(path)}${awayClass}${launch.answered ? " answered" : ""}`} style={shift} aria-label={t("nav.ask")}
        title={t("ask.fabTitle")} aria-haspopup="dialog" aria-keyshortcuts="Control+J Meta+J" onPointerDown={() => { pressed.current = pageSelection(); }}
        onClick={() => { const selected = pressed.current; pressed.current = undefined; openAsk(undefined, selected); }}>
        <AskMascot />
      </button>
      <ReviewInvite className={`${placeOf(path)}${awayClass}`} style={shift} hidden={launch.open || launch.answered} />
      {launch.answered && <span className={`ask-fab-note${placeOf(path)}${awayClass}`} style={shift} role="status">{t("ask.answered")}</span>}
      {loaded && (
        <LoadErrorBoundary onClose={() => { closeAsk(); setLoaded(false); }}>
          <Suspense fallback={null}>
            <AskPage open={launch.open} want={launch.want} quote={launch.quote} here={hereOf(path)} onClose={closeAsk} onAnswered={askAnswered} />
          </Suspense>
        </LoadErrorBoundary>
      )}
    </>
  );
}
