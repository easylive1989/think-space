import { Suspense, useState } from "react";
import type { SpaceKind } from "@think/shared";
import { useSeen } from "../shell/seen";
import { useAskPlaceNone } from "../shell/ask-launch";
import { TrashedNotice } from "../ui/TrashedNotice";
import { useAuth } from "../auth/auth";
import { lazyWithReload } from "../lazy-with-reload";
import { Loading } from "../ui/Loading";
import { NotFoundPage } from "./NotFoundPage";
import { loadFreeBoard, loadLoopDiagram, loadMindMap, useBoardLoad } from "./board-load";
import { t } from "../i18n";

const FreeBoardPage = lazyWithReload(() => loadFreeBoard().then((m) => ({ default: m.FreeBoardPage })));
const MindMapPage = lazyWithReload(() => loadMindMap().then((m) => ({ default: m.MindMapPage })));
const LoopDiagramPage = lazyWithReload(() => loadLoopDiagram().then((m) => ({ default: m.LoopDiagramPage })));

/** the editor of this kind downloaded (or not: then drawing it asks again, and says what went wrong) */
const editorReady = (kind: SpaceKind | undefined) => (kind === "mindmap" ? MindMapPage : kind === "loops" ? LoopDiagramPage : FreeBoardPage).preload();

/**
 * `/s/<id>`: a board, in the editor of its kind. Its elements are read first, once, and handed over (board-load.ts).
 * A mind map or a causal loop diagram never loads Excalidraw, and a free board never loads their code.
 */
export function SpaceRoute({ params }: { params: { spaceId: string } }) {
  const spaceId = decodeURIComponent(params.spaceId);
  const [again, setAgain] = useState(0);
  const load = useBoardLoad(spaceId, again, editorReady);
  useSeen("space", load.state === "ready" ? load.data.space.id : undefined);
  const { loading: authLoading } = useAuth();
  // a board not there: 問 AI need not wait for its page
  useAskPlaceNone(load.state === "notfound" || load.state === "error" ? spaceId : null);

  // the editors wire their save safeguards on mount, so they must know for sure whether this is the owner
  if (load.state === "loading" || authLoading) return <Loading />;
  // in the trash: the owner is told when it goes for good, and can bring it back here
  if (load.state === "notfound" && load.trash) {
    return (
      <main className="center-page">
        <div className="center-card"><TrashedNotice id={spaceId} notice={load.trash} onRestored={() => setAgain((n) => n + 1)} /></div>
      </main>
    );
  }
  if (load.state === "notfound") return <NotFoundPage message={t("canvas.boardMissing")} />;
  if (load.state === "error") return <p className="page error">{t("pages.loadFailedWhy", { message: load.message })}</p>;
  return (
    <Suspense fallback={<Loading />}>
      {load.data.space.kind === "mindmap" ? <MindMapPage key={spaceId} data={load.data} />
        : load.data.space.kind === "loops" ? <LoopDiagramPage key={spaceId} data={load.data} />
        : <FreeBoardPage key={spaceId} data={load.data} />}
    </Suspense>
  );
}
