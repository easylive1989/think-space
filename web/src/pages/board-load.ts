import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api/client";
import type { SpaceKind, TrashedNotice } from "@think/shared";
import { trashNoticeOf } from "../ui/TrashedNotice";
import { boardKindHint, noteBoardKind } from "./board-kinds";
import type { SpaceElements } from "./space-load";
import { aheadOf, readPageAhead, takeAheadOf } from "../shell/ahead";
import { lazyWithReload } from "../lazy-with-reload";

/** each kind's editor, loaded apart: a mind map or a causal loop diagram never loads Excalidraw, nor one another's code */
export const loadFreeBoard = () => import("./CanvasPage");
export const loadMindMap = () => import("../mindmap/MindMapPage");
export const loadLoopDiagram = () => import("../loopdiagram/LoopDiagramPage");

export const FreeBoardPage = lazyWithReload(() => loadFreeBoard().then((m) => ({ default: m.FreeBoardPage })));
export const MindMapPage = lazyWithReload(() => loadMindMap().then((m) => ({ default: m.MindMapPage })));
export const LoopDiagramPage = lazyWithReload(() => loadLoopDiagram().then((m) => ({ default: m.LoopDiagramPage })));

/** the editor of this kind downloaded (or not: then drawing it asks again, and says what went wrong) */
export const editorReady = (kind: SpaceKind | undefined) => (kind === "mindmap" ? MindMapPage : kind === "loops" ? LoopDiagramPage : FreeBoardPage).preload();

const aheadKey = (id: string) => `board:${id}`;
/** reads a board, and downloads its editor, before it is gone to (shell/prepare.ts) */
export const boardAhead = (id: string): Promise<void> => readPageAhead(aheadKey(id), () => api.getElements(id), (data) => {
  noteBoardKind(id, data.space.kind);
  return editorReady(data.space.kind);
});

export type BoardLoad =
  | { id: string; state: "loading" }
  | { id: string; state: "notfound"; trash?: TrashedNotice }
  | { id: string; state: "error"; message: string }
  | { id: string; state: "ready"; data: SpaceElements };

/**
 * A board's elements, read once and handed to the editor of its kind (`/s/<id>`, the panel beside what is read). When
 * this tab already knows the board's kind (board-kinds.ts) that editor's code loads meanwhile; the kind read is noted.
 * `prepare`: waited for before the board is said to be ready (its editor's code), so that one loader is shown, not two.
 */
export function useBoardLoad(spaceId: string, again = 0, prepare?: (kind: SpaceKind | undefined) => Promise<void>): BoardLoad {
  const [load, setLoad] = useState<BoardLoad>(() => {
    const data = aheadOf<SpaceElements>(aheadKey(spaceId));
    return data ? { id: spaceId, state: "ready", data } : { id: spaceId, state: "loading" };
  });
  const came = useRef(load.state === "ready");
  useEffect(() => {
    let live = true;
    const asked = takeAheadOf<SpaceElements>(aheadKey(spaceId));
    // (read, and drawn, already)
    if (came.current) { came.current = false; return; }
    setLoad({ id: spaceId, state: "loading" });
    const hint = boardKindHint(spaceId);
    if (hint === "mindmap") void loadMindMap().catch(() => {});
    else if (hint === "loops") void loadLoopDiagram().catch(() => {});
    else if (hint === "free") void loadFreeBoard().catch(() => {});
    (asked ?? api.getElements(spaceId)).then(
      async (data) => {
        noteBoardKind(spaceId, data.space.kind);
        if (live && prepare) await prepare(data.space.kind);
        if (live) setLoad({ id: spaceId, state: "ready", data });
      },
      (err) => {
        if (!live) return;
        setLoad(err instanceof ApiError && (err.status === 404 || err.status === 401)
          ? { id: spaceId, state: "notfound", trash: trashNoticeOf(err) } : { id: spaceId, state: "error", message: String(err) });
      },
    );
    return () => { live = false; };
  }, [spaceId, again]);
  // the first render for another board: what was read for the one before is not it
  return load.id === spaceId ? load : { id: spaceId, state: "loading" };
}
