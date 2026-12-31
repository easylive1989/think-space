import { Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { deviceStorage } from "../ui/device-storage";
import { LoadErrorBoundary } from "../LoadErrorBoundary";
import { lazyWithReload } from "../lazy-with-reload";
import { mayLeave } from "./leave-guard";
import { openSearch } from "./search-event";
import { G_WAIT_MS, gotoTargets, keyOf, nextStep, pageKeys, readSingleKeys, singleKeysOn, typingIn } from "./shortcuts";
import { t } from "../i18n";

// the list of keys: asked for by ?, so no page downloads it before
const ShortcutHelp = lazyWithReload(() => import("./ShortcutHelp").then((m) => ({ default: m.ShortcutHelp })));

/**
 * 全站快捷鍵 (the owner's, on the pages with the ribbon): one keydown listener for the whole site. ? lists the keys,
 * / searches, g and a second key goes somewhere (through the page's leave guard, as the ribbon does), and the open
 * page's own keys (useShortcuts). None while typing or composing, with a dialog open, on a board or in a book, or once
 * turned off on 設定 › 閱讀.
 */
export function Shortcuts() {
  const [path, navigate] = useLocation();
  const pathRef = useRef(path);
  pathRef.current = path;
  const [helpOpen, setHelpOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const gAt = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const stopWaiting = () => {
      gAt.current = null;
      window.clearTimeout(timer.current);
      setWaiting(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !singleKeysOn(pathRef.current) || !readSingleKeys(deviceStorage())) return;
      const target = e.composedPath()[0] ?? e.target;
      // (a modal dialog open, or the menu over selected words: 畫線, 送到白板)
      if (typingIn(target) || document.querySelector("dialog:modal, .hl-menu")) { if (gAt.current !== null) stopWaiting(); return; }
      const key = keyOf(e);
      if (key === null) {
        // a key that types nothing (Shift alone) keeps g waiting; anything else ends it
        if (gAt.current !== null && !["Shift", "CapsLock"].includes(e.key)) stopWaiting();
        return;
      }
      const step = nextStep(gAt.current, key, e.timeStamp);
      if (step.kind === "start") {
        e.preventDefault();
        gAt.current = e.timeStamp;
        setWaiting(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(stopWaiting, G_WAIT_MS);
        return;
      }
      if (step.kind === "goto") {
        e.preventDefault();
        stopWaiting();
        const to = gotoTargets(__TRIAL__).find((g) => g.key === step.key);
        if (to) void mayLeave().then((ok) => { if (ok) navigate(to.href); });
        return;
      }
      if (key === "?") { e.preventDefault(); setHelpOpen(true); return; }
      if (key === "/") { e.preventDefault(); openSearch(); return; }
      const own = pageKeys()?.keys.find((k) => k.key === key);
      if (own) { e.preventDefault(); own.run(); }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); window.clearTimeout(timer.current); };
  }, [navigate]);

  return (
    <>
      {waiting && (
        <div className="key-hint" role="status">
          <span className="key-hint-head">{t("help.gHint")}</span>
          {gotoTargets(__TRIAL__).map((g) => (
            <span key={g.key} className="key-hint-item"><kbd>{g.key}</kbd> {t(g.label)}</span>
          ))}
        </div>
      )}
      {helpOpen && (
        <LoadErrorBoundary onClose={() => setHelpOpen(false)}>
          <Suspense fallback={null}><ShortcutHelp onClose={() => setHelpOpen(false)} /></Suspense>
        </LoadErrorBoundary>
      )}
    </>
  );
}
