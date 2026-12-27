import { useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import type { SpaceKind, TrashedNotice } from "@think/shared";
import { trashNoticeOf } from "../ui/TrashedNotice";
import { boardKindHint, noteBoardKind } from "./board-kinds";
import type { SpaceElements } from "./space-load";

/** each kind's editor, loaded apart: a mind map or a causal loop diagram never loads Excalidraw, nor one another's code */
export const loadFreeBoard = () => import("./CanvasPage");
export const loadMindMap = () => import("../mindmap/MindMapPage");
export const loadLoopDiagram = () => import("../loopdiagram/LoopDiagramPage");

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
  const [load, setLoad] = useState<BoardLoad>({ id: spaceId, state: "loading" });
  useEffect(() => {
    let live = true;
    setLoad({ id: spaceId, state: "loading" });
    const hint = boardKindHint(spaceId);
    if (hint === "mindmap") void loadMindMap().catch(() => {});
    else if (hint === "loops") void loadLoopDiagram().catch(() => {});
    else if (hint === "free") void loadFreeBoard().catch(() => {});
    api.getElements(spaceId).then(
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
