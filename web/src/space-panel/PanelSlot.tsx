import { Suspense, useCallback, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { rightDock } from "../shell/ask-launch";
import { useLocation } from "wouter";
import { lazyWithReload } from "../lazy-with-reload";
import { LoadErrorBoundary } from "../LoadErrorBoundary";
import { clampPanelWidth } from "./panel-state";
import { followHref } from "../shell/search-event";
import type { SpacePanelHandle } from "./use-space-panel";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";

// the panel (and the editor of the board it opens, Excalidraw for a free board): nothing is read for it until it is opened
const SpacePanel = lazyWithReload(() => import("./SpacePanel").then((m) => ({ default: m.SpacePanel })));

/** the panel at the right of a reader, after a line that is dragged (or moved with ← →) to make it wider */
export function PanelSlot({ panel, reading }: {
  panel: SpacePanelHandle;
  /** the article read beside it, not picked for it */
  reading?: string;
}) {
  const [, navigate] = useLocation();
  const wrap = useRef<HTMLDivElement>(null);
  // the 問 AI button keeps clear of the panel
  const docked = useCallback((el: HTMLDivElement | null) => { wrap.current = el; return rightDock(el); }, []);
  if (!panel.open) return null;
  const widthAt = (x: number) => clampPanelWidth(window.innerWidth - x, window.innerWidth);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    // while dragged, only the width is drawn again (not the page beside it, nor the canvas); kept once let go
    if (e.currentTarget.hasPointerCapture(e.pointerId)) wrap.current?.style.setProperty("--panel-width", `${widthAt(e.clientX)}px`);
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    panel.setWidth(widthAt(e.clientX), true);
  };
  const shown = clampPanelWidth(panel.width, window.innerWidth);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowLeft" ? 32 : e.key === "ArrowRight" ? -32 : 0;
    if (!step) return;
    e.preventDefault();
    panel.setWidth(clampPanelWidth(shown + step, window.innerWidth), true);
  };
  return (
    <div ref={docked} className="space-panel-wrap" style={{ "--panel-width": `${panel.width}px` } as CSSProperties}>
      <div className="space-panel-divider" role="separator" aria-orientation="vertical" aria-label={t("panel.resize")}
        aria-valuenow={Math.round(shown)} tabIndex={0}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey} />
      <LoadErrorBoundary>
        <Suspense fallback={<Loading className="space-panel-loading" />}>
          <SpacePanel spaceId={panel.spaceId} {...(panel.articleId ? { articleId: panel.articleId } : {})} {...(reading ? { reading } : {})}
            focus={panel.focus} onPick={panel.pick} onPickArticle={panel.pickArticle} onClose={panel.close}
            onPage={(href) => followHref(href, navigate)} control={panel.control} />
        </Suspense>
      </LoadErrorBoundary>
    </div>
  );
}
