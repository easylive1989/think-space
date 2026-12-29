import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { useLocation } from "wouter";
import type { ElementSummary, SpaceGroupRecord, SpaceRecord } from "@think/shared";
import { api } from "../api/client";
import { CanvasNav } from "../canvas/CanvasNav";
import { CanvasTitle } from "../canvas/CanvasTitle";
import { InfoPanel, type InfoTab } from "../canvas/InfoPanel";
import type { RevisionWatch } from "../canvas/revision-watch";
import { saveSpaceChange } from "../canvas/space-save";
import { EditSpaceDialog } from "../pages/EditSpaceDialog";
import { SearchDialog } from "../search/SearchDialog";
import type { SearchTarget } from "../search/SearchResults";
import { BACK, backTo } from "../shell/places";
import { onSearchRequest } from "../shell/search-event";
import { SyncLight } from "../shell/SyncLight";
import type { MenuItem } from "../ui/Menu";
import { t } from "../i18n";
import { copyBoardLink } from "./board-page";

// What a mind map's page and a causal loop diagram's have around the drawing: the title row, the zoom, 資訊, the edit
// dialog and the search. The keys and the tools are each page's own.

/** the board itself: its name and group (which the edit dialog changes), and the dialogs open over it */
export function useDiagramFrame(space: SpaceRecord, owner: boolean, inPanel: boolean) {
  const [info, setInfo] = useState(space);
  const [editingSpace, setEditingSpace] = useState(false);
  const [groups, setGroups] = useState<SpaceGroupRecord[]>([]);
  useEffect(() => { if (owner) api.listGroups().then(setGroups, () => {}); }, [owner]);
  const [searching, setSearching] = useState(false);
  // the ribbon's 搜尋 opens this board's own search (in a panel, the page beside it has its own)
  useEffect(() => (owner && !inPanel ? onSearchRequest(() => setSearching(true)) : undefined), [owner, inPanel]);
  return {
    owner, inPanel, info, setInfo, groups, editingSpace, setEditingSpace, searching, setSearching,
    /** renamed or moved to another group elsewhere */
    onSpace: (s: Pick<SpaceRecord, "name" | "groupId">) => setInfo((i) => ({ ...i, name: s.name, groupId: s.groupId })),
  };
}
type Frame = ReturnType<typeof useDiagramFrame>;

/** the title row (back, the board's name and menu, search, 資訊) and the tools under it */
export function DiagramHead({ frame, className, headEl, phone, more, tools, showNotice, mayLeave, onShowAll, onToggleInfo }: {
  frame: Frame;
  className: string;
  headEl: RefObject<HTMLDivElement | null>;
  phone: boolean;
  /** more for the board's menu on a phone */
  more?: MenuItem[];
  tools: ReactNode;
  showNotice(text: string, ok?: boolean): void;
  mayLeave(): Promise<boolean>;
  onShowAll(): void;
  onToggleInfo(): void;
}) {
  const [, navigate] = useLocation();
  const { owner, inPanel, info, groups, setEditingSpace, setSearching } = frame;
  const goBack = async () => { if (await mayLeave()) navigate(backTo("/spaces"), { state: BACK }); };
  return (
    <div className={className} ref={headEl}>
      <div className="canvas-head">
        <div className="canvas-title">
          {owner && !inPanel && <button className="back" aria-label={t("diagram.allBoards")} title={t("diagram.allBoards")} onClick={() => void goBack()}>←</button>}
          <CanvasTitle spaceName={info.name} compact={inPanel} groupName={owner ? groups.find((g) => g.id === info.groupId)?.name : undefined}
            onEdit={owner ? () => setEditingSpace(true) : undefined}
            onCopyLink={owner && !__TRIAL__ ? () => void copyBoardLink(info.id, showNotice) : undefined}
            // the tools have them, except on a phone
            onShowAll={phone ? onShowAll : undefined}
            more={phone ? more : undefined} />
          {owner && !inPanel && <SyncLight placement="canvas" />}
        </div>
        <CanvasNav onSearch={owner ? () => setSearching(true) : undefined} onToggleInfo={owner ? onToggleInfo : undefined} />
      </div>
      {!phone && tools}
    </div>
  );
}

export function ZoomTools({ className, zoom, view }: { className: string; zoom: number; view: RefObject<{ zoomBy(factor: number): void } | null> }) {
  return (
    <div className={className} role="group" aria-label={t("diagram.zoom")}>
      <button type="button" className="icon-only sm" aria-label={t("diagram.zoomOut")} title={t("diagram.zoomOut")} onClick={() => view.current?.zoomBy(1 / 1.2)}>−</button>
      <span aria-live="polite">{Math.round(zoom * 100)}%</span>
      <button type="button" className="icon-only sm" aria-label={t("diagram.zoomIn")} title={t("diagram.zoomIn")} onClick={() => view.current?.zoomBy(1.2)}>{t("diagram.plus")}</button>
    </div>
  );
}

/** the edit dialog, the search and 資訊, each when it is open */
export function DiagramDialogs({ frame, watch, refreshKey, infoTab, onInfoTab, elementId, words, onOpenSummary, onOpenResult }: {
  frame: Frame;
  watch: Pick<RevisionWatch, "ownSaveStarted" | "noteOwnBump" | "ownSaveFailed">;
  refreshKey: number | null;
  infoTab: InfoTab | null;
  onInfoTab(tab: InfoTab | null): void;
  /** the one selected, whose relations 資訊 shows */
  elementId: string | null;
  /** 資訊's words for what is selected here (這個節點) */
  words: { tab: string; pick: string };
  onOpenSummary(summary: ElementSummary): void;
  onOpenResult(target: SearchTarget): void;
}) {
  const { owner, inPanel, info, setInfo, groups, editingSpace, setEditingSpace, searching, setSearching } = frame;
  return (
    <>
      {editingSpace && (
        <EditSpaceDialog space={info} groups={groups} onClose={() => setEditingSpace(false)}
          save={(patch) => saveSpaceChange(watch, info, () => api.updateSpace(info.id, patch))}
          onSaved={(saved) => { setInfo(saved); setEditingSpace(false); }} />
      )}
      {searching && <SearchDialog onClose={() => setSearching(false)} onOpen={onOpenResult} here={info.id} />}
      {owner && infoTab && (
        <InfoPanel tab={infoTab} onTab={onInfoTab} elementId={elementId} shareable={false}
          spaceId={info.id} refreshKey={refreshKey} onOpen={onOpenSummary} onGo={() => {}}
          onClose={() => onInfoTab(null)} under={inPanel ? "stacked" : "row"} items={{ ...words, arrows: false }} />
      )}
    </>
  );
}

/** copy, cut and paste while the board has the keyboard (`hasFocus`); each handler is read as it is now */
export function useBoardClipboard(on: boolean, handlers: { hasFocus(): boolean; onCopy(e: ClipboardEvent, cut: boolean): void; onPaste(e: ClipboardEvent): void }) {
  const [latest] = useState(() => ({ handlers }));
  latest.handlers = handlers;
  useEffect(() => {
    if (!on) return;
    const listen = (run: (e: ClipboardEvent) => void) => (e: ClipboardEvent) => { if (latest.handlers.hasFocus()) run(e); };
    const listeners = {
      copy: listen((e) => latest.handlers.onCopy(e, false)), cut: listen((e) => latest.handlers.onCopy(e, true)),
      paste: listen((e) => latest.handlers.onPaste(e)),
    };
    for (const [name, fn] of Object.entries(listeners)) document.addEventListener(name as "copy", fn);
    return () => { for (const [name, fn] of Object.entries(listeners)) document.removeEventListener(name as "copy", fn); };
  }, [on, latest]);
}

/** a link's ?focus=, or where the panel says to open; its work done, the address loses it (a reload shows the board as it is) */
export function useInitialFocus(panel: { focus?: string | null } | undefined, has: (id: string) => boolean): string | null {
  const [initial] = useState(() => {
    const id = panel ? panel.focus : new URLSearchParams(window.location.search).get("focus");
    return id && has(id) ? id : null;
  });
  useEffect(() => {
    if (!panel && new URLSearchParams(window.location.search).has("focus")) history.replaceState(history.state, "", window.location.pathname);
  }, [panel]);
  return initial;
}
