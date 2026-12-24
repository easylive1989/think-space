import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement, ExcalidrawEmbeddableElement, NonDeleted } from "@excalidraw/excalidraw/element/types";
import { plainSticky, type BoardProposalContent } from "@think/shared";
import { CardView } from "../cards/CardView";
import { excalidrawLang } from "../i18n/locale";
import { t } from "../i18n";
import { ArticleCardView } from "./ArticleCardView";
import { BoardCardView } from "./BoardCardView";
import { EmbedView } from "./EmbedView";
import { PageCardView } from "./PageCardView";
import { articleOf, boardOf, cardData, filesForScene, isEmbed, pageOf } from "./element-mapping";
import { markAt, proposalPreview, type PreviewMark, type ProposalPreview as ProposalPreview_ } from "./proposal-preview";

/**
 * A free board's proposal looked at (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 5): a canvas of
 * its own over the board's, only to look at, drawing the board as proposed with each change framed in its colour and
 * signed. The board's own canvas stays as it is underneath, so nothing proposed is ever in what it saves.
 */

interface Props {
  spaceId: string;
  /** the board's scene as it is now */
  live: readonly ExcalidrawElement[];
  /** where the board is looked at from: the preview starts there */
  view: { scrollX: number; scrollY: number; zoom: number };
  proposal: BoardProposalContent;
  /** the change looked at: framed heavier and brought into view */
  current: string | null;
  /** the changes left out (with what cannot be without them): drawn as they will be after all, their marks faded */
  declined: readonly string[];
  /** a marked element pressed */
  onPick(id: string): void;
  validateEmbeddable(link: string): boolean;
  /** it is left: where it was looked at from last */
  onLeave(view: Props["view"]): void;
}

const SIGNS = { added: "+", changed: "~", removed: "−" };
const TOKENS = { added: "--ok", changed: "--warn", removed: "--danger" };
const BADGE = 22;
const nothing = () => {};
/** how see-through what is left out is drawn (Excalidraw's 0–100): a mark, and what will not be added after all */
const DECLINED_OPACITY = 30;

/** the scene: the board as proposed, what is left out as it will be after all, and the marks over it */
function sceneOf(preview: ProposalPreview_, current: string | null, declined: readonly string[]): ExcalidrawElement[] {
  const out = new Set(declined);
  const how = new Map(preview.changes.map((c) => [c.id, c]));
  const elements = preview.elements.map((el) => {
    if (!out.has(el.id)) return el;
    // (not added after all: faded; not deleted after all: as it is)
    const c = how.get(el.id);
    return c?.change === "added" ? { ...el, opacity: DECLINED_OPACITY } : c?.change === "removed" ? { ...el, opacity: c.opacity ?? 100 } : el;
  });
  return [...elements, ...markElements(preview.marks, current, out)] as ExcalidrawElement[];
}

/** the marks as elements of the preview's scene (they pan and zoom with it) */
function markElements(marks: readonly PreviewMark[], current: string | null, declined: ReadonlySet<string>): ExcalidrawElement[] {
  const style = getComputedStyle(document.documentElement);
  const paper = style.getPropertyValue("--gray-0").trim();
  return convertToExcalidrawElements(marks.flatMap((m) => {
    const color = style.getPropertyValue(TOKENS[m.change]).trim();
    return [
      {
        type: "rectangle" as const, id: `mark:${m.id}`, x: m.x, y: m.y, width: m.width, height: m.height, angle: m.angle as never,
        strokeColor: color, backgroundColor: "transparent", strokeWidth: m.id === current ? 4 : 2,
        strokeStyle: m.change === "removed" ? "dashed" as const : "solid" as const, roughness: 0, roundness: { type: 3 as const },
      },
      {
        type: "ellipse" as const, id: `sign:${m.id}`, x: m.x - BADGE / 2, y: m.y - BADGE / 2, width: BADGE, height: BADGE,
        strokeColor: color, backgroundColor: color, fillStyle: "solid" as const, roughness: 0,
        label: { text: SIGNS[m.change], strokeColor: paper, fontSize: 16, fontFamily: 5 as never },
      },
    ];
  }), { regenerateIds: false }).map((el) => {
    const of = (el.type === "text" ? el.containerId : el.id)?.replace(/^(mark|sign):/, "") ?? "";
    return { ...el, roughness: 0, opacity: declined.has(of) ? DECLINED_OPACITY : 100 };
  }) as ExcalidrawElement[];
}

export default function ProposalPreview({ spaceId, live, view, proposal, current, declined, onPick, validateEmbeddable, onLeave }: Props) {
  // the board as it was when the proposal was opened: what changes on it meanwhile is not followed (the proposal is
  // checked against the board when it is applied)
  const [preview] = useState(() => proposalPreview(live, proposal));
  const [excalidraw, setExcalidraw] = useState<ExcalidrawImperativeAPI | null>(null);
  const initialData = useMemo(() => ({
    elements: sceneOf(preview, current, declined),
    files: Object.fromEntries(filesForScene(preview.elements).map((f) => [f.id, f])),
    appState: { viewBackgroundColor: "#ffffff", scrollX: view.scrollX, scrollY: view.scrollY, zoom: { value: view.zoom as never } },
    scrollToContent: false,
    // (once: the scene is changed through the API after that)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  // the change looked at is framed heavier and brought into view: once each time it is another one
  const shownFor = useRef<string | null | undefined>(undefined);
  const drawnFor = useRef("");
  const left = declined.join(" ");
  useEffect(() => {
    if (!excalidraw) return;
    if (drawnFor.current !== `${current} ${left}`) {
      drawnFor.current = `${current} ${left}`;
      excalidraw.updateScene({ elements: sceneOf(preview, current, left ? left.split(" ") : []) });
    }
    if (shownFor.current === current) return;
    shownFor.current = current;
    const mark = preview.marks.find((m) => m.id === current);
    const el = mark && excalidraw.getSceneElements().find((e) => e.id === `mark:${mark.id}`);
    if (el) excalidraw.scrollToContent(el, { fitToViewport: true, viewportZoomFactor: 0.5, maxZoom: 1, animate: true });
  }, [excalidraw, preview, current, left]);

  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    if (!excalidraw) return;
    // (read as it goes: once Excalidraw is gone its state is too)
    let last = view;
    const off = excalidraw.onScrollChange((scrollX, scrollY, zoom) => { last = { scrollX, scrollY, zoom: zoom.value }; });
    return () => { off(); leave.current(last); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excalidraw]);

  const renderEmbeddable = useCallback((el: NonDeleted<ExcalidrawEmbeddableElement>) => {
    const data = cardData(el);
    if (data) return <CardView id={el.id} spaceId={spaceId} data={data} color={plainSticky(el).backgroundColor} readOnly onCommit={nothing} onMention={nothing} />;
    const board = boardOf(el);
    if (board) return <BoardCardView spaceId={board} onOpen={nothing} />;
    const article = articleOf(el);
    if (article) return <ArticleCardView articleId={article} onOpen={nothing} />;
    const page = pageOf(el);
    if (page) return <PageCardView page={page.page} title={page.title} cover={page.cover} />;
    return isEmbed(el) ? <EmbedView url={el.link!} title={String(el.customData?.title ?? "")} /> : null;
  }, [spaceId]);

  // a press on a marked element (not the end of a drag that moved the board) looks at that change
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: PointerEvent) => { down.current = { x: e.clientX, y: e.clientY }; };
  const onPointerUp = (e: PointerEvent) => {
    const from = down.current;
    down.current = null;
    // (not a press on Excalidraw's own buttons, the zoom's, over the board)
    if (!excalidraw || !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4 || (e.target as Element).closest("button, .layer-ui__wrapper__footer")) return;
    const s = excalidraw.getAppState();
    const mark = markAt(preview.marks, (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX, (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY);
    if (mark) onPick(mark.id);
  };

  return (
    <div className="canvas-preview" role="region" aria-label={t("canvas.proposedBoard")} onPointerDownCapture={onPointerDown} onPointerUpCapture={onPointerUp}>
      <Excalidraw
        excalidrawAPI={setExcalidraw}
        initialData={initialData}
        langCode={excalidrawLang()}
        viewModeEnabled
        validateEmbeddable={validateEmbeddable}
        renderEmbeddable={renderEmbeddable}
        onLinkOpen={(_el, event) => event.preventDefault()}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, clearCanvas: false, export: false, saveAsImage: false, toggleTheme: false, changeViewBackgroundColor: false } }}
      />
    </div>
  );
}
