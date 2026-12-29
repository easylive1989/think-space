import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { useLocation } from "wouter";
import type { ElementRecord, SpaceRecord } from "@think/shared";
import { api } from "../api/client";
import { createRevisionWatch, type RevisionWatch } from "../canvas/revision-watch";
import { mentionResolver } from "../cards/mention-resolver";
import type { SpaceElements } from "../pages/space-load";
import { drainInBackground } from "../save/drain";
import { confirmLosingRefused } from "../save/confirm-refused";
import { boardEdited } from "../shell/seen";
import { createElementQueue, type ElementQueue, type QueueAdapter, type SaveQueueState } from "../save/element-queue";
import { followTarget, type SearchTarget } from "../search/SearchResults";
import type { BoardPanel } from "../space-panel/board-panel";
import { setLeaveGuard, type Leaving } from "../shell/leave-guard";
import { reportSave } from "../shell/sync-state";
import { useNoFocusZoom } from "../ui/no-focus-zoom";
import type { DiagramItem, ElementDoc, Local } from "./element-doc";
import type { RemoteMerge } from "./remote";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";

/**
 * A diagram's page kept in step with the server (a mind map's, a causal loop diagram's):
 * what is changed is saved as it goes (the owner's queue, the sync light), what was changed elsewhere (another tab, the
 * think CLI, AI 生成) is read and taken in without a reload, and leaving (the page, the panel beside what is read, the
 * tab) waits for what is pending or asks first.
 */
export interface BoardSyncOptions<T extends DiagramItem> {
  data: SpaceElements;
  owner: boolean;
  panel?: BoardPanel;
  doc: ElementDoc<T, unknown>;
  adapter: QueueAdapter<Local<T>>;
  /** this diagram brought up to the server's elements (diagram/remote.ts) */
  merge(o: {
    local: readonly Local<T>[]; server: readonly ElementRecord[]; knownVersion: (id: string) => number | undefined;
    isUnsaved: (id: string) => boolean; holds: (id: string) => boolean; editing: string | null;
  }): RemoteMerge<T>;
  /** the element being typed in, if any: a merge leaves it alone, leaving warns */
  editing(): string | null;
  /** what is being typed goes into the diagram (and so to the server) without ending the edit */
  syncEditor(): void;
  /** the page is going: an edit still open ends, keeping what was typed */
  endEditOnLeave(): void;
  /** said when `n` elements changed here were changed elsewhere too, and the server's copies were taken */
  conflictNotice(n: number): string;
  /** asked before leaving with `n` changes that the server refused, as changed elsewhere since */
  lostConfirm(n: number): string;
  showNotice(text: string): void;
  /** before what changed elsewhere is read (AI 生成's messages, checked) */
  beforePull?(): Promise<void>;
  /** the board as read again: its name, who sees it, its group */
  onSpace(space: SpaceRecord): void;
}

export interface BoardSync<T extends DiagramItem> {
  saveState: SaveQueueState;
  /** the owner's save queue (a visitor has none) */
  queue: ElementQueue<Local<T>> | null;
  watch: RevisionWatch;
  /** sends what is pending now (and what is being typed) */
  flushAll(keepalive: boolean): Promise<void>;
  /** brings in what was changed elsewhere ("later": it could not read the board now) */
  pull(): Promise<boolean | "later">;
  /** an element is no longer typed in: what changed elsewhere meanwhile, or kept its words from being saved, comes in */
  editEnded(id: string): void;
  mayLeave(why?: Leaving): Promise<boolean>;
  /** what is pending saved first; then there, or (in a panel) wherever the panel opens it */
  go(target: SearchTarget): Promise<void>;
  /** when the last save landed (資訊 reads its relations again then) */
  lastSavedAt: number | null;
  /** the page is gone: nothing more is brought in */
  left: MutableRefObject<boolean>;
}

export function useBoardSync<T extends DiagramItem>(options: BoardSyncOptions<T>): BoardSync<T> {
  const { data, owner, doc, panel } = options;
  const space = data.space;
  const [, navigate] = useLocation();
  const latest = useRef(options);
  latest.current = options;

  const [saveState, setSaveState] = useState<SaveQueueState>({ status: "saved", lastSavedAt: null });
  const saveKey = useId();
  useEffect(() => { if (owner) reportSave(saveKey, saveState); }, [owner, saveKey, saveState]);
  useEffect(() => () => reportSave(saveKey, null), [saveKey]);
  // iOS zooms the page in on a node being typed in (its words are under 16px) and leaves it zoomed
  useNoFocusZoom();
  const lastSavedRef = useRef<number | null>(null);
  if (saveState.status === "saved") lastSavedRef.current = saveState.lastSavedAt;
  const pull = useRef<() => Promise<boolean | "later">>(async () => false);
  /** one read of the board, taken in; the read running, and the one asked for after it */
  const readRemote = useRef<() => Promise<boolean | "later">>(async () => false);
  const pulling = useRef<Promise<boolean | "later"> | null>(null);
  const pullNext = useRef<Promise<boolean | "later"> | null>(null);
  /** this tab's saves: how many were sent, and how many are not answered yet (a read of the board meanwhile may miss them) */
  const saving = useRef({ sent: 0, open: 0 });
  /** elements changed elsewhere while they were typed in, not brought in yet */
  const behind = useRef(new Set<string>());
  const left = useRef(false);
  const pullLost = useRef((tries = 0) => {
    void pull.current().then((r) => {
      if (r !== true && tries < 5 && !left.current) window.setTimeout(() => pullLost.current(tries + 1), 2000);
    });
  });
  /** each element's server version, for a visitor (the owner's queue keeps its own) */
  const [seen] = useState(() => new Map(data.elements.map((e) => [e.id, e.version])));

  const [watch] = useState(() => createRevisionWatch({
    initialRevision: data.revision,
    initialCardRevision: data.cardRevision,
    fetchRevision: () => api.revision(space.id),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
    isHidden: () => document.hidden,
    // whatever moved the revision on, the board takes it in (and a message of AI 生成's, from another tab or device,
    // may have moved it)
    onStale: () => {},
    explain: async () => {
      await latest.current.beforePull?.().catch(() => {});
      return pull.current();
    },
  }));
  useEffect(() => () => watch.dispose(), [watch]);

  const [queue] = useState<ElementQueue<Local<T>> | null>(() => owner ? createElementQueue({
    adapter: options.adapter,
    initial: doc.all(),
    serverVersions: Object.fromEntries(data.elements.map((e) => [e.id, e.version])),
    onConflict: () => pullLost.current(),
    onSaveStart: () => { saving.current.sent++; saving.current.open++; watch.ownSaveStarted(); boardEdited(space.id); },
    onSaved: (result) => { saving.current.open--; watch.noteOwnSave(result.revision); },
    onSaveFailed: () => { saving.current.open--; watch.ownSaveFailed(); },
    readBack: async () => (await api.getElements(space.id)).elements,
    save: (batch, opts) => api.saveElements(space.id, batch, opts),
    now: Date.now,
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
  }) : null);

  useEffect(() => {
    if (!queue) return;
    const stop = doc.subscribe(() => queue.observe(doc.all()));
    let lastSavedAt: number | null = null;
    const unsubscribe = queue.subscribe((s) => {
      setSaveState(s);
      // a save may have renamed a node another one mentions
      if (s.status === "saved" && s.lastSavedAt !== lastSavedAt) { lastSavedAt = s.lastSavedAt; mentionResolver.invalidate(); }
    });
    return () => { stop(); unsubscribe(); };
  }, [queue, doc]);

  const flushAll = useCallback((keepalive: boolean) => {
    if (!queue) return Promise.resolve();
    latest.current.syncEditor();
    queue.observe(doc.all());
    return queue.flushNow({ keepalive });
  }, [queue, doc]);

  useEffect(() => {
    if (!queue) return;
    const onHide = () => { void flushAll(true); };
    const onVisibility = () => { if (document.visibilityState === "hidden") void flushAll(true); };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (queue.hasUnsaved() || queue.lostChanges() > 0 || queue.refusedChanges() > 0 || latest.current.editing()) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [flushAll, queue]);

  // leaving the page: an edit still open ends (a new node left empty goes), and what is pending keeps being sent
  useLayoutEffect(() => () => {
    left.current = true;
    if (!queue) return;
    if (latest.current.editing()) latest.current.endEditOnLeave();
    void flushAll(false).finally(() => {
      if (queue.hasUnsaved()) drainInBackground(queue);
      else queue.dispose();
    });
  }, [flushAll, queue]);

  // ---- changes made elsewhere: taken in, nothing to reload. One read at a time (an older read landing after a newer
  // one would take back what that one brought in); asked again meanwhile, one more read after it
  pull.current = () => {
    if (!pulling.current) {
      pulling.current = readRemote.current().finally(() => { pulling.current = null; });
      return pulling.current;
    }
    pullNext.current ??= pulling.current.catch(() => "later" as const).then(() => {
      pullNext.current = null;
      return pull.current();
    });
    return pullNext.current;
  };
  readRemote.current = async () => {
    // a read that crossed one of this tab's saves may have the board from before it, which would look like elements
    // deleted elsewhere: such a read is not used, the saves are let finish and the board is read again
    let fresh: SpaceElements | null = null;
    for (let tries = 0; tries < 3 && !fresh; tries++) {
      if (saving.current.open > 0) await queue?.flushNow();
      const sent = saving.current.sent;
      if (saving.current.open > 0) continue;
      let read: SpaceElements;
      try {
        read = await api.getElements(space.id);
      } catch {
        return "later";
      }
      if (saving.current.sent === sent && saving.current.open === 0) fresh = read;
    }
    if (!fresh || left.current) return "later";
    // a save of this tab's whose answer never came is not a change made elsewhere
    queue?.recognise(fresh.elements);
    const o = latest.current;
    const known = (id: string) => (queue ? queue.knownVersion(id) : seen.get(id));
    const merge = o.merge({
      local: doc.all(), server: fresh.elements, knownVersion: known,
      isUnsaved: (id) => !!queue?.isUnsaved(id), holds: (id) => queue?.holds(id) ?? true, editing: o.editing(),
    });
    if (merge.behind) behind.current.add(merge.behind);
    if (merge.changes.length) doc.replace(merge.changes);
    if (queue) queue.adopt(merge.adopt.map((a) => ({ el: doc.get(a.id)!, serverVersion: a.serverVersion })).filter((a) => a.el));
    else for (const a of merge.adopt) seen.set(a.id, a.serverVersion);
    o.onSpace(fresh.space);
    if (merge.conflicts > 0) o.showNotice(o.conflictNotice(merge.conflicts));
    if (merge.changes.length) mentionResolver.invalidate();
    watch.adoptRevision(fresh.revision);
    return true;
  };

  // ---- leaving
  const mayLeave = async (why: Leaving = "leave") => {
    const mayLose = async () => {
      const lost = queue?.lostChanges() ?? 0;
      return lost === 0 || (await confirmFirst(latest.current.lostConfirm(lost), t("ui.leave")));
    };
    const lostBefore = queue?.lostChanges() ?? 0;
    if (!(await mayLose())) return false;
    if (queue && (queue.hasUnsaved() || latest.current.editing())) {
      await flushAll(false);
      if (queue.hasUnsaved() && !(await confirmFirst(why === "logout"
        ? t("diagram.logoutUnsaved")
        : t("diagram.leaveUnsaved"), t(why === "logout" ? "pages.logout" : "ui.leave")))) return false;
    }
    // the save just made may be the first to find that something was changed elsewhere
    if (queue && queue.lostChanges() > lostBefore && !(await mayLose())) return false;
    return !queue || confirmLosingRefused(queue);
  };
  const leaveRef = useRef(mayLeave);
  leaveRef.current = mayLeave;
  useEffect(() => setLeaveGuard((why) => leaveRef.current(why)), []);
  const go = async (target: SearchTarget) => {
    if (!(await mayLeave())) return;
    if (panel) panel.go(target);
    else followTarget(target, navigate);
  };
  // the panel asks before it closes or shows another board; a diagram takes no highlights (送到白板 asks with its dialog)
  const control = panel?.control;
  useEffect(() => {
    if (!control) return;
    const mine = { ready: () => true, mayLeave: () => leaveRef.current() };
    control.current = mine;
    return () => { if (control.current === mine) control.current = null; };
  }, [control]);

  return {
    saveState, queue, watch, flushAll,
    pull: () => pull.current(),
    editEnded: (id) => {
      const missed = behind.current.delete(id);
      if (missed || queue?.isStuck(id)) pullLost.current();
    },
    mayLeave, go, lastSavedAt: lastSavedRef.current, left,
  };
}
