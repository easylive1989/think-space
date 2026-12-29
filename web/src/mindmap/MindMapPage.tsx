import { DIAGRAM_PHONE } from "../diagram/phone";
import { copyBoardLink, useBoardOpen, useIdleLoad, useNotice } from "../diagram/board-page";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useLocation } from "wouter";
import {
  FOLDER_COLORS, MENTION_RE, mindNodesOf, mindOutline, mindTree, newElementId, parseOutline,
  type AgentJob, type MindColor, type MindNode, type MindTree, type SpaceGroupRecord,
} from "@think/shared";
import { api } from "../api/client";
import { useAuth } from "../auth/auth";
import { CanvasTitle } from "../canvas/CanvasTitle";
import { CanvasNav } from "../canvas/CanvasNav";
import { InfoPanel, type InfoTab } from "../canvas/InfoPanel";
import { saveSpaceChange } from "../canvas/space-save";
import { EditSpaceDialog, type SpacePatch } from "../pages/EditSpaceDialog";
import type { SpaceElements } from "../pages/space-load";
import type { BoardPanel } from "../space-panel/board-panel";
import type { QueueAdapter } from "../save/element-queue";
import { SearchDialog } from "../search/SearchDialog";
import { onSearchRequest } from "../shell/search-event";
import { SyncLight } from "../shell/SyncLight";
import { Menu } from "../ui/Menu";
import { useMedia } from "../ui/use-media";
import { compose, createMindDoc, sameNode, type LocalNode } from "./mind-doc";
import { MindMapView, type MindViewHandle } from "./MindMapView";
import { agentWrites, agentWriteText } from "./agent-writes";
import { afterRemoval } from "./navigate";
import { mergeRemote } from "./remote";
import type { Drop } from "./drop";
import { typeAhead } from "../diagram/early-keys";
import type { EditEnd } from "../diagram/NodeEditor";
import { useBoardSync } from "../diagram/use-board-sync";
import { reviewItems } from "../diagram/board-review";
import { useDiagramAgent } from "../diagram/use-diagram-agent";
import {
  addChild, addSibling, invert, moveBranch, pasteOutline, removeBranches, setColor, setFolded, setLayout, setText,
  shiftBranch, topmost, type Change,
} from "./tree-ops";
import { BACK, backTo } from "../shell/places";
import { t } from "../i18n";
import { Segmented } from "../ui/Segmented";

/**
 * A mind map's page (docs/superpowers/specs/2026-11-26-board-types-design.md): the map, the title row (back, the
 * board's name and menu, search, 資訊) and, for the owner, the tools and a phone's bar of actions. Everything typed or
 * moved is saved as it goes, like a free board's cards; changes made elsewhere are taken in without a reload.
 * With `panel` it is the panel beside what is read instead (docs/superpowers/specs/2026-11-26-mindmap-reading-panel-design.md):
 * no ←, the ribbon's 搜尋 left to the page, what it opens going through the panel.
 */

/** the editor's code, once loaded (it is loaded while the page is idle, so the first key typed already has it) */
let editorModule: typeof import("../diagram/NodeEditor") | null = null;
const loadEditor = () => import("../diagram/NodeEditor").then((m) => { editorModule = m; return m; });

const MIND_COLOR_LABEL: Record<MindColor, string> = {
  red: t("mind.colorRed"), orange: t("mind.colorOrange"), yellow: t("mind.colorYellow"), green: t("mind.colorGreen"), blue: t("mind.colorBlue"), purple: t("mind.colorPurple"), pink: t("mind.colorPink"),
};

const plain = (n: MindNode): MindNode => ({ id: n.id, text: n.text, data: n.data });
const nodeLabel = (n: MindNode) => n.text.replace(MENTION_RE, "$2").split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 20);

const mindAdapter: QueueAdapter<LocalNode> = {
  id: (n) => n.id,
  version: (n) => n.v,
  deleted: (n) => !!n.deleted,
  ready: () => true,
  toInput: (n) => ({ id: n.id, kind: "node", text: n.text, data: n.data }),
  name: (n) => { const l = nodeLabel(n); return l ? t("mind.nodeNamed", { label: l }) : undefined; },
};

/** the map after these changes, for the next of several moves */
function treeAfter(tree: MindTree<MindNode>, changes: readonly Change[]): MindTree<MindNode> {
  const nodes = new Map<string, MindNode>(tree.byId);
  for (const c of changes) {
    if (c.after) nodes.set(c.id, c.after);
    else nodes.delete(c.id);
  }
  return mindTree([...nodes.values()])!;
}

/** a node opened from a link inside folded branches: each of them, opened this time */
function foldsAbove(tree: MindTree<MindNode>, id: string): string[] {
  const out: string[] = [];
  for (let at = tree.parentOf.get(id); at !== undefined; at = tree.parentOf.get(at)) {
    if (tree.byId.get(at)?.data.folded) out.push(at);
  }
  return out;
}

interface Editing {
  id: string;
  select: "all" | "end";
  /** what made the node for this edit (it goes again if nothing is typed) */
  created: Change[];
  /** the node as it was when the edit started */
  start: MindNode;
  /** the words to start from, when they are not the node's (a key typed before the editor's code was there) */
  text?: string;
  nonce: number;
}

/** while a proposal is looked at: nothing is selected, no key edits */
const NONE: readonly string[] = [];
const noop = () => {};

export function MindMapPage({ data, panel }: { data: SpaceElements; panel?: BoardPanel }) {
  const { owner } = useAuth();
  const [, navigate] = useLocation();
  const space = data.space;
  const [doc] = useState(() => createMindDoc(mindNodesOf(data.elements)));
  useSyncExternalStore(doc.subscribe, doc.version);
  const tree = doc.tree();
  const view = useRef<MindViewHandle>(null);
  const phone = useMedia(DIAGRAM_PHONE);

  // ---- where the page starts: ?focus=<node> selects a node and opens the folds it is behind (this time only); in a
  // panel, the panel says (the address is the page's beside it)
  const [initialFocus] = useState(() => {
    const id = panel ? panel.focus : new URLSearchParams(window.location.search).get("focus");
    return id && tree?.byId.has(id) ? id : null;
  });
  // the link has done its work: a reload shows the map as it is
  useEffect(() => {
    if (!panel && new URLSearchParams(window.location.search).has("focus")) history.replaceState(history.state, "", window.location.pathname);
  }, [panel]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(initialFocus && tree ? foldsAbove(tree, initialFocus) : []));
  const [selected, setSelectedState] = useState<string[]>(() => (initialFocus && owner ? [initialFocus] : []));
  const [editing, setEditing] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  editingRef.current = editing;
  const [editorReady, setEditorReady] = useState(!!editorModule);
  const [zoom, setZoom] = useState(1);
  const { notice, showNotice } = useNotice();

  // only nodes there and in sight (one deleted elsewhere, or in a branch folded elsewhere, drops out of the selection)
  const shown = useMemo(
    () => (tree ? selected.filter((id) => tree.byId.has(id) && foldsAbove(tree, id).every((f) => open.has(f))) : []),
    [selected, tree, open],
  );
  const active = shown.at(-1) ?? null;
  const setSelected = useCallback((ids: string[]) => setSelectedState(ids), []);

  // the editor's code, loaded while nothing else is going on
  useIdleLoad(owner, !!editorModule, () => void loadEditor().then(() => setEditorReady(true), () => {}));

  // ---- the space itself (its name and group, which the edit dialog changes)
  const [info, setInfo] = useState(space);
  const [editingSpace, setEditingSpace] = useState(false);
  const [groups, setGroups] = useState<SpaceGroupRecord[]>([]);
  useEffect(() => { if (owner) api.listGroups().then(setGroups, () => {}); }, [owner]);
  const [searching, setSearching] = useState(false);
  const [infoPanel, setInfoPanel] = useState<InfoTab | null>(null);

  // ---- AI 生成 (docs/superpowers/specs/2026-11-26-mindmap-ai-connector-design.md 3.2): the agent writes the map on the
  // server; each write (and each undo) is taken in as it lands, and with the panel shut a toast says what it did
  const pageEl = useRef<HTMLDivElement>(null);
  const headEl = useRef<HTMLDivElement>(null);
  const ai = useDiagramAgent({
    spaceId: space.id, owner, inPanel: !!panel, phone, pageEl, headEl,
    infoOpen: !!infoPanel, closeInfo: () => setInfoPanel(null),
    pull: () => sync.pull(), left: () => sync.left.current,
    took: (job) => {
      const tree = doc.tree();
      if (!tree) return agentWriteText({ added: [], changed: [], deleted: 0 });
      const wrote = agentWrites(job, (id) => tree.byId.has(id));
      // what it added, or else what it changed; never while a node is being typed in
      const pick = wrote.added.length ? wrote.added : wrote.changed;
      if (pick.length && !editingRef.current) showNodes(tree, pick);
      return agentWriteText(wrote);
    },
    undoRefused: t("mind.undoStale"),
    show: (ids) => view.current?.reveal(ids),
    showNotice,
  });

  // ---- saving, and what was changed elsewhere (another tab, the think CLI, AI 生成): taken in, nothing to reload
  /** what is being typed: its words (null when nothing is), what puts them in the map, and what ends the edit; set below */
  const editorText = useRef<() => string | null>(() => null);
  const syncEditor = useRef<() => void>(() => {});
  const endEditRef = useRef<(how: EditEnd, text: string) => void>(() => {});
  const sync = useBoardSync<MindNode>({
    data, owner, panel, doc, adapter: mindAdapter, merge: mergeRemote,
    editing: () => editingRef.current?.id ?? null,
    syncEditor: () => syncEditor.current(),
    endEditOnLeave: () => {
      const e = editingRef.current;
      if (e) endEditRef.current("outside", editorText.current() ?? e.text ?? e.start.text);
    },
    conflictNotice: (n) => t("mind.remoteChanged", { n }),
    lostConfirm: (n) => t("mind.remoteLeave", { n }),
    showNotice,
    beforePull: () => ai.recheck(),
    onSpace: (s) => setInfo((i) => ({ ...i, name: s.name, groupId: s.groupId })),
  });
  const { queue, watch, flushAll, mayLeave, go } = sync;

  /** nodes selected, the folds above them opened this time; the first (a new branch's top) is the one kept in view */
  const showNodes = (tree: MindTree<MindNode>, ids: string[]) => {
    const folds = ids.flatMap((id) => foldsAbove(tree, id));
    if (folds.length) setOpen((o) => new Set([...o, ...folds]));
    setSelectedState([...ids.slice(1), ids[0]!]);
    view.current?.reveal(ids);
  };
  /** 看改了哪裡: what a message wrote that is still here */
  const showAgentJob = (job: AgentJob) => {
    const tree = doc.tree();
    if (!tree) return;
    const wrote = agentWrites(job, (id) => tree.byId.has(id));
    const ids = [...wrote.added, ...wrote.changed];
    if (!ids.length) { showNotice(t("mind.agentGone")); return; }
    showNodes(tree, ids);
    view.current?.centre(ids[0]!);
  };

  // the ribbon's 搜尋 opens this map's own search (in a panel, the page beside it has its own)
  const inPanel = !!panel;
  useEffect(() => (owner && !inPanel ? onSearchRequest(() => setSearching(true)) : undefined), [owner, inPanel]);

  /** a node of this map: selected, the folds above it opened this time, and brought to the middle */
  const focusNode = useCallback((id: string) => {
    const tree = doc.tree();
    if (!tree?.byId.has(id)) return false;
    const folds = foldsAbove(tree, id);
    if (folds.length) setOpen((o) => new Set([...o, ...folds]));
    if (owner) setSelectedState([id]);
    view.current?.centre(id);
    return true;
  }, [doc, owner]);

  const { onMention, openSummary, openSearchResult } = useBoardOpen(space.id, focusNode, go);

  const copyLink = () => copyBoardLink(space.id, showNotice);
  const saveSpace = (patch: SpacePatch) => saveSpaceChange(watch, info, () => api.updateSpace(space.id, patch));
  const goBack = async () => { if (await mayLeave()) navigate(backTo("/spaces"), { state: BACK }); };

  // ---- changing the map
  const focusView = () => view.current?.focus();
  const apply = (changes: readonly Change[] | null, select?: string[]) => {
    if (!changes || changes.length === 0) return false;
    doc.apply(changes);
    if (select) setSelectedState(select);
    return true;
  };

  const startEdit = (id: string, select: "all" | "end", created: Change[] = [], text?: string) => {
    const node = doc.get(id);
    if (!node || node.deleted) return;
    setEditing({ id, select, created, start: plain(node), text, nonce: Date.now() });
    setSelectedState([id]);
    if (!editorModule) void loadEditor().then(() => setEditorReady(true), () => {});
  };
  /** a new node (made without a step of its own: the edit that follows records it), then typing in it */
  const addAndEdit = (make: (tree: MindTree<LocalNode>, id: string) => Change[]) => {
    const tree = doc.tree();
    if (!tree) return;
    const id = newElementId();
    const created = make(tree, id);
    if (!created.some((c) => c.id === id)) return;
    doc.apply(created, { history: false });
    startEdit(id, "end", created);
  };

  const syncText = useCallback((text: string) => {
    const e = editingRef.current;
    const tree = doc.tree();
    if (!e || !tree) return;
    doc.apply(setText(tree, e.id, text), { history: false });
  }, [doc]);
  syncEditor.current = () => {
    const text = editorText.current();
    if (text !== null) syncText(text);
  };

  const endEdit = useCallback((how: EditEnd, text: string) => {
    const e = editingRef.current;
    if (!e) return;
    editingRef.current = null;
    editorText.current = () => null;
    setEditing(null);
    const now = doc.get(e.id);
    const tree = doc.tree();
    // what the edit made besides the node (its parent unfolded, its siblings' keys) and was changed elsewhere since is
    // neither taken back nor kept for 復原: either would put the old copy back over what was written there
    const made = e.created.filter((c) => {
      const n = doc.get(c.id);
      return c.id === e.id || sameNode(n && !n.deleted ? plain(n) : null, c.after);
    });
    if (now && !now.deleted && tree) {
      if (how === "cancel" || (text.trim() === "" && e.created.length > 0)) {
        // as it was before: a node made for this edit goes again
        doc.apply(invert(compose([...made, { id: e.id, before: e.start, after: plain(now) }])), { history: false });
        if (e.created.length && e.start.data.parent) setSelectedState([e.start.data.parent]);
        if (how === "tab") how = "commit";
      } else {
        // spaces around the words (a mention picked last leaves one) are not kept
        doc.apply(setText(tree, e.id, text === e.start.text ? text : text.trim()), { history: false });
        doc.record([...made, { id: e.id, before: e.start, after: plain(doc.get(e.id)!) }]);
      }
    }
    // its words were not saved, changed elsewhere meanwhile: the server's copy comes in now the edit is over
    if (queue?.isStuck(e.id)) sync.pullLost();
    if (how !== "outside") focusView();
    if (how === "tab" && doc.get(e.id) && !doc.get(e.id)!.deleted) addAndEdit((tt, id) => addChild(tt, e.id, id));
  }, [doc, queue]);
  endEditRef.current = endEdit;

  const undo = () => {
    const back = doc.undo();
    if (back) selectAfter(back);
  };
  const redo = () => {
    const again = doc.redo();
    if (again) selectAfter(again);
  };
  /** after 復原 or 重做: the node it brought back, moved or changed, or the parent of the one it took away */
  const selectAfter = (changes: readonly Change[]) => {
    const tree = doc.tree();
    if (!tree) return;
    const there = changes.filter((c) => c.after && tree.byId.has(c.id));
    const kept = there.find((c) => !c.before || c.before.text !== c.after!.text || c.before.data.parent !== c.after!.data.parent) ?? there[0];
    if (kept) { setSelectedState([kept.id]); view.current?.centre(kept.id); return; }
    const parent = changes.find((c) => !c.after && c.before)?.before?.data.parent;
    setSelectedState([parent && tree.byId.has(parent) ? parent : tree.root.id]);
  };

  const remove = () => {
    const tree = doc.tree();
    if (!tree) return;
    const ids = topmost(tree, shown).filter((id) => id !== tree.root.id);
    if (!ids.length) return;
    const layout = view.current?.layout();
    const next = layout ? afterRemoval(layout, ids) : null;
    if (apply(removeBranches(tree, ids))) setSelectedState(next && doc.tree()?.byId.has(next) ? [next] : [tree.root.id]);
  };

  const fold = useCallback((id: string, folded: boolean) => {
    const tree = doc.tree();
    if (!tree) return;
    // a branch opened this time only closes back; a visitor opens and closes for this time only
    if (open.has(id) && folded) {
      setOpen((o) => { const n = new Set(o); n.delete(id); return n; });
      return;
    }
    if (!owner) {
      setOpen((o) => { const n = new Set(o); if (folded) n.delete(id); else n.add(id); return n; });
      return;
    }
    doc.apply(setFolded(tree, id, folded));
    // what is selected inside the branch goes out of sight: its top is selected instead
    if (folded) setSelectedState((sel) => (sel.some((s) => s !== id && isBelow(tree, s, id)) ? [id] : sel));
  }, [doc, open, owner]);

  const moveTo = (ids: string[], drop: Drop) => {
    let tree: MindTree<MindNode> | null = doc.tree();
    if (!tree) return;
    const all: Change[] = [];
    const before = drop.kind === "child" ? null : drop.before;
    for (const id of ids) {
      const c = moveBranch(tree, id, drop.parent, before);
      if (!c?.length) continue;
      all.push(...c);
      tree = treeAfter(tree, c);
    }
    apply(compose(all), ids);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    const tree = doc.tree();
    if (!owner || !tree) return;
    if (editingRef.current) {
      // (once it is there the editor has the keyboard: this is only while its code is on the way)
      if (!editorReady) { editingRef.current = typeAhead(editingRef.current, e); setEditing(editingRef.current); }
      return;
    }
    if (mod && (e.key === "z" || e.key === "Z")) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && (e.key === "y" || e.key === "Y")) { e.preventDefault(); redo(); return; }
    if (mod) return;
    if (e.key === "Escape") { setSelectedState([]); return; }
    const at = active ?? null;
    if (!at) {
      // Tab leaves the map then (it adds a child to a selected node)
      if (["Enter", "F2", " "].includes(e.key)) { e.preventDefault(); setSelectedState([tree.root.id]); }
      return;
    }
    if (e.key === "Tab" && !e.shiftKey && !e.altKey) { e.preventDefault(); addAndEdit((tt, id) => addChild(tt, at, id)); return; }
    if (e.key === "Enter" && !e.altKey) { e.preventDefault(); addAndEdit((tt, id) => addSibling(tt, at, id)); return; }
    if (e.key === "F2") { e.preventDefault(); startEdit(at, "end"); return; }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(); return; }
    if (e.key === " " && !e.altKey) {
      e.preventDefault();
      const n = tree.byId.get(at);
      if (n && tree.childrenOf.has(at)) fold(at, !n.data.folded || open.has(at));
      return;
    }
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const p = view.current?.layout().nodes.get(at);
      // the left side's main branches are drawn bottom to top
      const up = e.key === "ArrowUp" ? -1 : 1;
      apply(shiftBranch(tree, at, (p?.depth === 1 && p.side === -1 ? -up : up) as -1 | 1));
      return;
    }
    // a key that types: the editor opens on it in this same keydown and takes the key, replacing the words
    if ((e.key.length === 1 && !e.altKey) || e.key === "Process") {
      if (!editorModule) {
        e.preventDefault();
        startEdit(at, "end", [], e.key === "Process" ? undefined : e.key);
        return;
      }
      flushSync(() => startEdit(at, "all"));
    }
  };

  // ---- the clipboard: a branch as an indented list (anything else takes it as text); a list pasted as branches
  const mapHasFocus = () => !editingRef.current && !!document.activeElement?.closest(".mind-viewport");
  const clip = useRef({ shown, active });
  clip.current = { shown, active };
  useEffect(() => {
    if (!owner) return;
    const copy = (e: ClipboardEvent, cut: boolean) => {
      const tree = doc.tree();
      if (!mapHasFocus() || !tree || !clip.current.shown.length) return;
      const from = topmost(tree, clip.current.shown);
      e.clipboardData?.setData("text/plain", mindOutline(tree, { from }));
      e.preventDefault();
      if (cut) {
        const ids = from.filter((id) => id !== tree.root.id);
        const layout = view.current?.layout();
        const next = layout && ids.length ? afterRemoval(layout, ids) : null;
        if (doc.tree() && ids.length) {
          doc.apply(removeBranches(tree, ids));
          setSelectedState(next && doc.tree()?.byId.has(next) ? [next] : [tree.root.id]);
        }
      }
    };
    const onCopy = (e: ClipboardEvent) => copy(e, false);
    const onCut = (e: ClipboardEvent) => copy(e, true);
    const onPaste = (e: ClipboardEvent) => {
      const tree = doc.tree();
      if (!mapHasFocus() || !tree) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const { items, truncated } = parseOutline(text);
      if (!items.length) return;
      e.preventDefault();
      const under = clip.current.active ?? tree.root.id;
      const changes = pasteOutline(tree, under, items, newElementId);
      const tops = changes.filter((c) => c.after?.data.parent === under && !c.before).map((c) => c.id);
      doc.apply(changes);
      setSelectedState(tops.length ? tops : [under]);
      if (truncated) showNotice(t("mind.pasteMax"));
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, [owner, doc, showNotice]);

  if (!tree) return <p className="empty-note mind-empty">{t("mind.noRoot")}</p>;

  const activeNode = active ? tree.byId.get(active) : undefined;
  const activeIsMain = !!active && tree.parentOf.get(active) === tree.root.id;
  const activeHasKids = !!active && tree.childrenOf.has(active);
  const activeOpen = !!activeNode && (!activeNode.data.folded || open.has(active!));
  const mindLayout = tree.root.data.layout;

  const Editor = editorReady ? editorModule?.default : undefined;
  const editor = editing && (Editor ? (
    <Editor key={`${editing.id}:${editing.nonce}`} className="mind-editor" initialText={editing.text ?? editing.start.text} select={editing.text === undefined ? editing.select : "end"}
      spaceId={space.id} onSync={syncText} onEnd={endEdit} onText={(read) => { editorText.current = read; }} />
  ) : <span className="mind-words">{editing.text ?? editing.start.text}</span>);

  // a proposal looked at: the map as proposed (folded branches open), each change marked, nothing edited meanwhile
  const reviewing = ai.review?.proposal;
  const proposedTree = useMemo(() => (reviewing ? mindTree(reviewItems(doc.all(), reviewing, mindNodesOf)) : null), [reviewing, doc.version()]);
  const allOpen = useMemo(() => (proposedTree ? new Set(proposedTree.byId.keys()) : null), [proposedTree]);

  const tools = (
    // a click on a tool leaves the keyboard on the map (a menu takes it while it is open)
    <div className="mind-tools" role="toolbar" aria-label={t("mind.tools")}
      onMouseDown={(e) => { if (!(e.target as Element).closest(".menu")) e.preventDefault(); }}>
      {owner && (
        <Segmented role="group" aria-label={t("mind.layout")}>
          <button type="button" aria-pressed={!mindLayout} onClick={() => apply(setLayout(tree, undefined))}>{t("mind.layoutBoth")}</button>
          <button type="button" aria-pressed={mindLayout === "right"} onClick={() => apply(setLayout(tree, "right"))}>{t("mind.layoutRight")}</button>
          <button type="button" aria-pressed={mindLayout === "radial"} onClick={() => apply(setLayout(tree, "radial"))}>{t("mind.layoutRadial")}</button>
        </Segmented>
      )}
      {owner && activeIsMain && activeNode && (
        <Menu label={t("mind.branchColor")} buttonClassName="sm" items={[
          { label: t("mind.auto"), run: () => apply(setColor(tree, activeNode.id, undefined)) },
          ...FOLDER_COLORS.map((c) => ({
            label: MIND_COLOR_LABEL[c], icon: <span className="mind-swatch" style={{ background: `var(--folder-${c})` }} />,
            run: () => apply(setColor(tree, activeNode.id, c)),
          })),
        ]}>{t("diagram.color")}</Menu>
      )}
      {owner && activeHasKids && (
        <button type="button" className="sm" onClick={() => fold(active!, activeOpen)}>{activeOpen ? t("mind.fold") : t("mind.unfold")}</button>
      )}
      <button type="button" className="sm" onClick={() => view.current?.fit()}>{t("diagram.showAll")}</button>
      <div className="mind-zoom" role="group" aria-label={t("diagram.zoom")}>
        <button type="button" className="icon-only sm" aria-label={t("diagram.zoomOut")} title={t("diagram.zoomOut")} onClick={() => view.current?.zoomBy(1 / 1.2)}>−</button>
        <span aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" className="icon-only sm" aria-label={t("diagram.zoomIn")} title={t("diagram.zoomIn")} onClick={() => view.current?.zoomBy(1.2)}>{t("diagram.plus")}</button>
      </div>
    </div>
  );

  return (
    <div ref={pageEl} className={`canvas-page mind-page${panel ? " in-panel" : ""}${owner ? "" : " visitor"}${reviewing ? " diagram-reviewing" : ""}`}>
      <MindMapView ref={view} tree={proposedTree ?? tree} spaceId={space.id} editable={owner && !reviewing} selected={reviewing ? NONE : shown} onSelect={reviewing ? noop : setSelected}
        editing={editing?.id ?? null} editor={editor} open={allOpen ?? open} onFold={fold} onKeyDown={reviewing ? noop : onKeyDown}
        onEdit={(id) => startEdit(id, "end")} onDrop={moveTo} onMention={onMention} onZoom={setZoom} initialFocus={initialFocus} remember={!panel}
        />
      <div className="mind-head" ref={headEl}>
        <div className="canvas-head">
          <div className="canvas-title">
            {owner && !panel && <button className="back" aria-label={t("diagram.allBoards")} title={t("diagram.allBoards")} onClick={() => void goBack()}>←</button>}
            <CanvasTitle spaceName={info.name} compact={!!panel} groupName={owner ? groups.find((g) => g.id === info.groupId)?.name : undefined}
              onEdit={owner ? () => setEditingSpace(true) : undefined}
              onCopyLink={owner && !__TRIAL__ ? () => void copyLink() : undefined}
              // the tools have them, except on a phone
              onShowAll={phone ? () => view.current?.fit() : undefined}
              />
            {owner && !panel && <SyncLight placement="canvas" />}
          </div>
          <CanvasNav onSearch={owner ? () => setSearching(true) : undefined}
            onToggleInfo={owner ? () => setInfoPanel((open) => (open ? null : active ? "card" : "space")) : undefined} />
        </div>
        {!phone && tools}
      </div>
      {notice && <div className={`notice mind-notice${notice.ok ? " ok" : " warn"}`} role="status">{notice.text}</div>}
      {owner && phone && active && !editing && (
        <div className="mind-phone-bar" role="toolbar" aria-label={t("diagram.node")}>
          <button type="button" onClick={() => addAndEdit((tt, id) => addChild(tt, active, id))}>{t("mind.addChild")}</button>
          <button type="button" onClick={() => addAndEdit((tt, id) => addSibling(tt, active, id))}>{t("mind.addSibling")}</button>
          <button type="button" onClick={() => startEdit(active, "end")}>{t("diagram.edit")}</button>
          <button type="button" disabled={active === tree.root.id} onClick={remove}>{t("ui.delete")}</button>
          {activeHasKids && <button type="button" onClick={() => fold(active, activeOpen)}>{activeOpen ? t("mind.fold") : t("mind.unfold")}</button>}
        </div>
      )}
      {owner && ai.render({
        selectedNote: shown.length > 0 ? t("mind.agentSelected", { n: shown.length }) : null,
        context: () => ({ selected: clip.current.shown }),
        // the server reads the map as it is saved: what was changed here (and is being typed) goes first
        beforeSend: async () => {
          await flushAll(false);
          return queue?.hasUnsaved() ? t("mind.agentUnsaved") : null;
        },
        onShow: showAgentJob,
      })}
      {editingSpace && (
        <EditSpaceDialog space={info} groups={groups} save={saveSpace} onClose={() => setEditingSpace(false)}
          onSaved={(saved) => { setInfo(saved); setEditingSpace(false); }} />
      )}
      {searching && <SearchDialog onClose={() => setSearching(false)} onOpen={(target) => void openSearchResult(target)} here={space.id} />}
      {owner && infoPanel && (
        <InfoPanel tab={infoPanel} onTab={setInfoPanel} elementId={shown.length === 1 ? active : null} shareable={false}
          spaceId={space.id} refreshKey={sync.lastSavedAt} onOpen={(s) => void openSummary(s, s.id)} onGo={() => {}}
          onClose={() => setInfoPanel(null)} under={panel ? "stacked" : "row"} items={{ tab: t("diagram.thisNode"), pick: t("diagram.pickNode"), arrows: false }} />
      )}
    </div>
  );
}

function isBelow(tree: MindTree<MindNode>, id: string, ancestor: string): boolean {
  for (let at = tree.parentOf.get(id); at !== undefined; at = tree.parentOf.get(at)) if (at === ancestor) return true;
  return false;
}
