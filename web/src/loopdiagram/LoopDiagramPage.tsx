import { useBoardOpen, useNotice } from "../diagram/board-page";
import { DIAGRAM_PHONE } from "../diagram/phone";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import {
  addNextVariable, addVariable, connectVariables, findLoopLink, DIAGRAM_COLORS, LOOP_ADD_LINKS_MAX, LOOP_PASTE_MAX,
  loopItemsOf, loopMermaid, loopsOf, newElementId, parseLoopPaste, pasteLoops, removeLoopItems, reverseLoopLinks, setLoopColor,
  setLoopDelay, setLoopNote, setLoopSign, setLoopText,
  type AgentJob, type DiagramColor, type LoopChange, type LoopItem, type LoopNode, type LoopSign,
  loopDiagramOf,
} from "@think/shared";
import { useAuth } from "../auth/auth";
import type { InfoTab } from "../canvas/InfoPanel";
import { compose, invertChanges, plainItem, sameItem } from "../diagram/element-doc";
import { DiagramDialogs, DiagramHead, useBoardClipboard, useDiagramFrame, useInitialFocus, ZoomTools } from "../diagram/DiagramFrame";
import { useNodeEditing } from "../diagram/use-node-editing";
import { useBoardSync } from "../diagram/use-board-sync";
import { reviewItems } from "../diagram/board-review";
import { useDiagramAgent } from "../diagram/use-diagram-agent";
import { useCover, usePanelHead } from "../diagram/use-overlay";
import { t } from "../i18n";
import type { SpaceElements } from "../pages/space-load";
import type { BoardPanel } from "../space-panel/board-panel";
import { Menu, type MenuItem } from "../ui/Menu";
import { useMedia } from "../ui/use-media";
import { loopAgentPick, loopAgentWrites, loopAgentWriteText } from "./agent-writes";
import { createLoopDoc, loopAdapter, mergeLoop, type LocalDiagram } from "./loop-doc";
import { LoopDiagramView, type LoopViewHandle } from "./LoopDiagramView";
import { LoopList } from "./LoopList";
import { diagramColorName } from "../i18n/names";
import { Segmented } from "../ui/Segmented";
import { useLeaving } from "../ui/leaving";

/**
 * A causal loop diagram's page (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 5): the diagram, the title
 * row (back, the board's name and menu, search, 資訊) and, for the owner, the tools and a phone's bar of actions; the
 * list of its loops (迴路) at the right or as a drawer, and AI 生成 (2026-11-26-loop-diagram-ai-connector-design.md 3.2).
 * Everything typed or changed is saved as it goes; changes made elsewhere are taken in without a reload. With `panel`
 * it is the panel beside what is read instead.
 */

const Swatch = ({ color }: { color: DiagramColor | "white" }) => (
  <span className="diagram-swatch" style={{ background: color === "white" ? "var(--bg)" : `var(--note-${color})` }} />
);

/** what the loops depend on: the variables in their order and the links with their signs */
const loopsKey = (d: LocalDiagram) =>
  `${d.nodes.map((n) => n.id).join(" ")}|${d.links.map((l) => `${l.id}:${l.data.from}>${l.data.to}${l.data.sign}`).join(" ")}`;

/** while a proposal is looked at: nothing is selected, no key edits */
const NONE: readonly string[] = [];
const noop = () => {};

export function LoopDiagramPage({ data, panel }: { data: SpaceElements; panel?: BoardPanel }) {
  const { owner } = useAuth();
  const space = data.space;
  const [doc] = useState(() => createLoopDoc(loopItemsOf(data.elements)));
  useSyncExternalStore(doc.subscribe, doc.version);
  const diagram = doc.diagram();
  const view = useRef<LoopViewHandle>(null);
  const phone = useMedia(DIAGRAM_PHONE);

  // ---- the loops: found from the links (never kept); their names and hidden marks are kept on the chart
  const key = loopsKey(diagram);
  const found = useMemo(() => loopsOf(diagram), [key]);
  const loops = found.loops;
  const notes = diagram.chart?.data.loops;
  const { names, hidden } = useMemo(() => {
    const names = new Map<string, string>();
    const hidden = new Set<string>();
    for (const [k, n] of Object.entries(notes ?? {})) {
      if (n.name) names.set(k, n.name);
      if (n.hidden) hidden.add(k);
    }
    return { names, hidden };
  }, [notes]);
  const [lit, setLit] = useState<string | null>(null);
  const litShown = lit && loops.some((l) => l.key === lit) ? lit : null;

  // ---- where the page starts: ?focus=<variable or link> selects it; in a panel, the panel says
  const initialFocus = useInitialFocus(panel, (id) => diagram.byId.has(id) || diagram.linkById.has(id));
  const [selected, setSelectedState] = useState<string[]>(() => (owner && initialFocus ? [initialFocus] : []));
  const [connecting, setConnecting] = useState<{ from: string; target: string | null } | null>(null);
  const [zoom, setZoom] = useState(1);
  const { notice, showNotice } = useNotice();

  // only what is still there (one deleted elsewhere drops out of the selection)
  const shown = useMemo(() => selected.filter((id) => diagram.byId.has(id) || diagram.linkById.has(id)), [selected, diagram]);
  const active = shown.at(-1) ?? null;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const pickedVars = shown.filter((id) => diagram.byId.has(id));
  const pickedLinks = shown.filter((id) => diagram.linkById.has(id));
  const setSelected = useCallback((ids: string[]) => setSelectedState(ids), []);

  const frame = useDiagramFrame(space, owner, !!panel);
  const [infoPanel, setInfoPanelState] = useState<InfoTab | null>(null);

  // ---- 迴路: a card at the right, or a drawer at the bottom (a phone, a narrow panel); it, 資訊 and AI 生成 take turns
  const pageEl = useRef<HTMLDivElement>(null);
  const headEl = useRef<HTMLDivElement>(null);
  const narrowPanel = usePanelHead(!!panel, pageEl, headEl);
  const drawer = phone || narrowPanel;
  const dock = useRef<HTMLDivElement>(null);
  const dockLeaves = useLeaving(dock);
  const [listOpen, setListOpenState] = useState(false);
  const listCover = useCover(dock, listOpen, drawer);
  const setListOpen = (open: boolean) => {
    setListOpenState(open);
    if (open) {
      setInfoPanelState(null);
    }
  };
  const setInfoPanel = (next: InfoTab | null | ((t: InfoTab | null) => InfoTab | null)) => {
    setInfoPanelState((t) => {
      const value = typeof next === "function" ? next(t) : next;
      if (value) setListOpenState(false);
      return value;
    });
  };

  const nodeEdit = useNodeEditing<LoopNode, LoopChange>({
    owner, spaceId: space.id, editorClass: "loop-editor", wordsClass: "loop-text",
    node: (id) => { const n = doc.get(id); return n && !n.deleted && n.kind === "node" ? plainItem(n) as LoopNode : null; },
    onStart(id) {
      setConnecting(null);
      setSelectedState([id]);
    },
    write: (id, text) => doc.apply(setLoopText(doc.diagram(), id, text), { history: false }),
    settle(e, how, text) {
      const now = doc.get(e.id);
      if (!now || now.deleted) return how;
      // (as on a mind map: what was changed elsewhere since is neither taken back nor kept for 復原)
      const made = e.created.filter((c) => {
        const it = doc.get(c.id);
        return c.id === e.id || sameItem(it && !it.deleted ? it : null, c.after);
      });
      if (how === "cancel" || (text.trim() === "" && e.created.length > 0)) {
        // as it was before: a variable made for this edit goes again, with its link
        doc.apply(invertChanges(compose([...made, { id: e.id, before: e.start, after: plainItem(now) }])), { history: false });
        const from = e.created.find((c) => c.after?.kind === "link")?.after;
        setSelectedState(e.created.length && from?.kind === "link" ? [from.data.from] : e.created.length ? [] : [e.id]);
        return how === "tab" ? "commit" : how;
      }
      doc.apply(setLoopText(doc.diagram(), e.id, text === e.start.text ? text : text.trim()), { history: false });
      doc.record([...made, { id: e.id, before: e.start, after: plainItem(doc.get(e.id)!) }]);
      return how;
    },
    after(id, how) {
      sync.editEnded(id);
      if (how !== "outside") focusView();
      if (how === "tab" && doc.diagram().byId.has(id)) addNextAndEdit(id);
    },
  });

  // ---- AI 生成: the agent writes the diagram on the server; each write (and each undo) is taken in as it lands, and
  // with the panel shut a toast says what it did. Its panel, 迴路 and 資訊 take turns.
  const wroteNow = (job: AgentJob) => {
    const d = doc.diagram();
    return loopAgentWrites(job, { nodes: d.byId, links: d.linkById, chart: d.chart?.id ?? null });
  };
  /** variables and links selected (the first is the one kept in view) and brought into view */
  const showItems = (ids: string[]) => {
    setConnecting(null);
    setSelectedState([...ids.slice(1), ids[0]!]);
    view.current?.reveal(ids);
  };
  const connectingRef = useRef(connecting);
  connectingRef.current = connecting;
  const ai = useDiagramAgent({
    spaceId: space.id, owner, inPanel: !!panel, pageEl, headEl,
    pull: () => sync.pull(), left: () => sync.left.current,
    took: (job) => {
      const wrote = wroteNow(job);
      // the variables it added, else the links, else what it changed; never while a variable is typed in, nor while
      // one to link to is being picked (連到…)
      const pick = loopAgentPick(wrote);
      if (pick.length && !nodeEdit.now() && !connectingRef.current) showItems(pick);
      return loopAgentWriteText(wrote);
    },
    undoRefused: t("loop.undoStale"),
    show: (ids) => view.current?.reveal(ids),
    showNotice,
  });
  /** 看改了哪裡: what a message wrote that is still here */
  const showAgentJob = (job: AgentJob) => {
    const w = wroteNow(job);
    const ids = [...w.added.nodes, ...w.added.links, ...w.changed.nodes, ...w.changed.links];
    if (!ids.length) { showNotice(w.turned ? t("loop.agentNames") : t("loop.agentGone")); return; }
    showItems(ids);
    view.current?.centre(ids[0]!);
  };

  // ---- saving, and what was changed elsewhere (another tab, the think CLI): taken in, nothing to reload
  const sync = useBoardSync<LoopItem>({
    data, owner, panel, doc, adapter: loopAdapter, merge: mergeLoop,
    editing: () => nodeEdit.now()?.id ?? null,
    syncEditor: nodeEdit.sync,
    endEditOnLeave: nodeEdit.finish,
    conflictNotice: (n) => t("loop.conflict", { n }),
    lostConfirm: (n) => t("loop.lost", { n }),
    showNotice,
    // what AI 生成 wrote is taken in as its own (not 有新的變更)
    beforePull: () => ai.recheck(),
    onSpace: frame.onSpace,
  });
  const { queue, watch, flushAll, mayLeave, go } = sync;

  /** a variable or link of this diagram: selected and brought to the middle */
  const focusItem = useCallback((id: string) => {
    const d = doc.diagram();
    if (!d.byId.has(id) && !d.linkById.has(id)) return false;
    if (owner) setSelectedState([id]);
    view.current?.centre(id);
    return true;
  }, [doc, owner]);

  const { onMention, openSummary, openSearchResult } = useBoardOpen(space.id, focusItem, go);

  // ---- changing the diagram
  const focusView = () => view.current?.focus();
  useEffect(() => { if (owner && !panel) view.current?.focus(true); }, []);
  const apply = (changes: readonly LoopChange[], select?: string[]) => {
    if (changes.length === 0) return false;
    doc.apply(changes);
    if (select) setSelectedState(select);
    return true;
  };

  /** a variable on its own (＋ 變數, 新增變數), then typing in it */
  const addAndEdit = () => {
    const id = newElementId();
    const created = addVariable(doc.diagram(), id);
    doc.apply(created, { history: false });
    nodeEdit.start(id, "end", created);
  };
  /** the next variable after one, with a + link to it, then typing in it */
  const addNextAndEdit = (from: string) => {
    const id = newElementId();
    const created = addNextVariable(doc.diagram(), from, id, newElementId());
    if (!created.some((c) => c.id === id)) return;
    doc.apply(created, { history: false });
    nodeEdit.start(id, "end", created);
  };

  const undo = () => { const back = doc.undo(); if (back) selectAfter(back); };
  const redo = () => { const again = doc.redo(); if (again) selectAfter(again); };
  /** after 復原 or 重做: what it brought back or changed, or else where a link it took away started */
  const selectAfter = (changes: readonly LoopChange[]) => {
    const d = doc.diagram();
    const there = changes.filter((ch) => ch.after && ch.after.kind !== "chart" && (d.byId.has(ch.id) || d.linkById.has(ch.id)));
    const kept = there.find((ch) => ch.after!.kind === "node") ?? there[0];
    if (kept) { setSelectedState([kept.id]); view.current?.centre(kept.id); return; }
    const from = changes.map((ch) => ch.before).find((b) => b?.kind === "link");
    setSelectedState(from?.kind === "link" && d.byId.has(from.data.from) ? [from.data.from] : []);
  };

  /** what is selected after these go: a variable linked to the first, else where the first link started */
  const afterRemoval = (d: LocalDiagram, ids: readonly string[]) => {
    const gone = new Set(ids);
    for (const id of ids) {
      const near = [...(d.inTo.get(id) ?? []).map((l) => l.data.from), ...(d.outOf.get(id) ?? []).map((l) => l.data.to)];
      const link = d.linkById.get(id);
      if (link) near.push(link.data.from, link.data.to);
      const keep = near.find((n) => !gone.has(n));
      if (keep) return keep;
    }
    return null;
  };
  const remove = (ids: readonly string[] = shown) => {
    const d = doc.diagram();
    if (!ids.length) return;
    const next = afterRemoval(d, ids);
    if (apply(removeLoopItems(d, ids))) setSelectedState(next && doc.diagram().byId.has(next) ? [next] : []);
  };

  const linkVars = (from: string, to: string) => {
    setConnecting(null);
    focusView();
    const d = doc.diagram();
    if (from === to) return;
    const there = findLoopLink(d, from, to);
    if (there) { setSelectedState([there.id]); return; }
    const id = newElementId();
    apply(connectVariables(d, from, to, id), [id]);
  };
  const startConnect = () => {
    if (pickedVars.length !== 1) return;
    setConnecting({ from: pickedVars[0]!, target: null });
    focusView();
  };
  const sign = (s: LoopSign) => apply(setLoopSign(doc.diagram(), pickedLinks, s));
  const allDelayed = pickedLinks.length > 0 && pickedLinks.every((id) => diagram.linkById.get(id)?.data.delay);
  const toggleDelay = () => apply(setLoopDelay(doc.diagram(), pickedLinks, !allDelayed));
  const reverse = () => {
    const d = doc.diagram();
    if (!apply(reverseLoopLinks(d, pickedLinks)) && pickedLinks.length) showNotice(t("loop.reverseTaken"));
  };

  /** a loop's name or its mark hidden, kept on the chart (the names of loops no longer there go at the same time) */
  const note = (k: string, n: { name?: string; hidden?: boolean }) => {
    const d = doc.diagram();
    const live = new Set(loops.map((l) => l.key));
    // past the loops listed, the others' names are kept as they are
    if (found.more) for (const kept of Object.keys(d.chart?.data.loops ?? {})) live.add(kept);
    apply(setLoopNote(d, k, n, live, newElementId()));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    const d = doc.diagram();
    if (e.key === "Escape" && litShown && !connecting) { setLit(null); if (!owner) return; }
    if (!owner) return;
    if (nodeEdit.takesKey(e)) return;
    if (connecting) {
      if (e.key === "Escape") { e.preventDefault(); setConnecting(null); }
      else if (e.key === "Enter" && connecting.target) { e.preventDefault(); linkVars(connecting.from, connecting.target); }
      return;
    }
    if (mod && (e.key === "z" || e.key === "Z")) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && (e.key === "y" || e.key === "Y")) { e.preventDefault(); redo(); return; }
    if (mod) return;
    if (e.key === "Escape") { setSelectedState([]); return; }
    if (!active) {
      const first = view.current?.layout().order[0];
      if (["Enter", "F2", " "].includes(e.key) && first) { e.preventDefault(); setSelectedState([first]); }
      return;
    }
    const isLink = d.linkById.has(active);
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(); return; }
    if (isLink) {
      if (e.key === "+" || e.key === "=") { e.preventDefault(); sign("+"); return; }
      if (e.key === "-" || e.key === "_") { e.preventDefault(); sign("-"); return; }
      if (e.key === "d" || e.key === "D") { e.preventDefault(); toggleDelay(); return; }
      return;
    }
    if (e.key === "Tab" && !e.shiftKey && !e.altKey) { e.preventDefault(); addNextAndEdit(active); return; }
    if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); nodeEdit.start(active, "end"); return; }
    // a key that types: the editor opens on it in this same keydown and takes the key, replacing the words
    if ((e.key.length === 1 && !e.altKey && e.key !== " ") || e.key === "Process") {
      if (!nodeEdit.loaded()) {
        e.preventDefault();
        nodeEdit.start(active, "end", [], e.key === "Process" ? undefined : e.key);
        return;
      }
      flushSync(() => nodeEdit.start(active, "all"));
    }
  };

  // ---- the clipboard: what is selected as Mermaid; Mermaid (or lines of text) pasted as variables and links
  const clip = useRef({ shown, pickedVars });
  clip.current = { shown, pickedVars };
  useBoardClipboard(owner, {
    hasFocus: () => !nodeEdit.now() && !!document.activeElement?.closest(".loop-viewport"),
    onCopy(e, cut) {
      const d = doc.diagram();
      const { shown: picked, pickedVars: vars } = clip.current;
      if (!picked.length) return;
      // links alone: the variables at their ends
      const from = vars.length ? vars : [...new Set(picked.flatMap((id) => { const l = d.linkById.get(id); return l ? [l.data.from, l.data.to] : []; }))];
      e.clipboardData?.setData("text/plain", loopMermaid(d, { from }));
      e.preventDefault();
      if (cut) remove(picked);
    },
    onPaste(e) {
      const read = parseLoopPaste(e.clipboardData?.getData("text/plain") ?? "");
      if (!read || !read.paste.nodes.length) return;
      e.preventDefault();
      if (read.skipped) { showNotice(t("loop.pasteUnread", { n: read.skipped })); return; }
      if (read.truncated) { showNotice(t("loop.pasteTooMany", { vars: LOOP_PASTE_MAX, links: LOOP_ADD_LINKS_MAX })); return; }
      const { changes, nodes } = pasteLoops(doc.diagram(), read.paste, newElementId);
      doc.apply(changes);
      setSelectedState(nodes.length ? [...nodes.slice(1), nodes[0]!] : []);
      view.current?.reveal(nodes);
    },
  });

  // what a menu picks leaves the keyboard on the diagram (the menu gives it back to its button first), so Tab goes on
  const colorItems = (divided = false): MenuItem[] => (["white", ...DIAGRAM_COLORS] as const).map((c, i) => ({
    label: c === "white" ? t("loop.noColor") : diagramColorName(c), icon: <Swatch color={c} />, divided: divided && i === 0,
    run: () => { apply(setLoopColor(doc.diagram(), pickedVars, c === "white" ? undefined : c)); focusView(); },
  }));
  const signOf = pickedLinks.length && pickedLinks.every((id) => diagram.linkById.get(id)?.data.sign === "-") ? "-"
    : pickedLinks.length && pickedLinks.every((id) => diagram.linkById.get(id)?.data.sign === "+") ? "+" : null;

  // a proposal looked at: the diagram as proposed (its loops found anew), each change marked, nothing edited meanwhile
  const reviewing = ai.review?.proposal;
  const proposedDiagram = useMemo(() => (reviewing ? loopDiagramOf(reviewItems(doc.all(), reviewing, loopItemsOf)) : null), [reviewing, doc.version()]);
  const drawn = proposedDiagram ?? diagram;
  const drawnLoops = useMemo(() => (proposedDiagram ? loopsOf(proposedDiagram).loops : null), [proposedDiagram]) ?? loops;

  const tools = (
    <div className="diagram-tools" role="toolbar" aria-label={t("loop.tools")}
      onMouseDown={(e) => { if (!(e.target as Element).closest(".menu, .loop-list")) e.preventDefault(); }}>
      {owner && <button type="button" className="sm" onClick={addAndEdit}>{t("loop.addVariable")}</button>}
      {owner && pickedVars.length > 0 && <Menu label={t("diagram.color")} buttonClassName="sm" items={colorItems()}>{t("diagram.color")}</Menu>}
      {owner && pickedVars.length === 1 && (
        <button type="button" className="sm" aria-pressed={!!connecting} onClick={() => (connecting ? setConnecting(null) : startConnect())}>{t("loop.linkTo")}</button>
      )}
      {owner && pickedLinks.length > 0 && (
        <>
          <Segmented role="group" aria-label={t("loop.sign")}>
            <button type="button" aria-pressed={signOf === "+"} title={t("loop.signSame")} onClick={() => { sign("+"); focusView(); }}>{t("diagram.plus")}</button>
            <button type="button" aria-pressed={signOf === "-"} title={t("loop.signOpposite")} onClick={() => { sign("-"); focusView(); }}>−</button>
          </Segmented>
          <button type="button" className="sm" aria-pressed={allDelayed} onClick={() => { toggleDelay(); focusView(); }}>{t("loop.delay")}</button>
          <button type="button" className="sm" onClick={() => { reverse(); focusView(); }}>{t("loop.reverse")}</button>
        </>
      )}
      <button type="button" className="sm" aria-pressed={listOpen} onClick={() => setListOpen(!listOpen)}>
        {loops.length ? t("loop.loopsCount", { n: `${loops.length}${found.more ? "+" : ""}` }) : t("loop.loops")}
      </button>
      <button type="button" className="sm" onClick={() => view.current?.fit()}>{t("diagram.showAll")}</button>
      <ZoomTools className="diagram-zoom" zoom={zoom} view={view} />
    </div>
  );

  const light = (k: string | null) => {
    setLit(k);
    const loop = k ? loops.find((l) => l.key === k) : undefined;
    if (loop) view.current?.reveal([...loop.nodes]);
  };
  const activeIsVar = !!active && diagram.byId.has(active);
  return (
    <div ref={pageEl} className={`canvas-page diagram-page loop-page${panel ? " in-panel" : ""}${owner ? "" : " visitor"}${reviewing ? " diagram-reviewing" : ""}`}>
      <LoopDiagramView ref={view} diagram={drawn} loops={drawnLoops} names={names} hidden={hidden} lit={reviewing ? null : litShown} onLight={light}
        spaceId={space.id} editable={owner && !reviewing} selected={reviewing ? NONE : shown} onSelect={reviewing ? noop : setSelected}
        editing={nodeEdit.editing?.id ?? null} editor={nodeEdit.element} connecting={connecting}
        onConnectTarget={(id) => setConnecting((c) => (c ? { ...c, target: id } : c))}
        onConnect={linkVars} onConnectCancel={() => setConnecting(null)} onKeyDown={reviewing ? noop : onKeyDown} onEdit={(id) => nodeEdit.start(id, "end")}
        onAddNext={addNextAndEdit} onMention={onMention} onZoom={setZoom} initialFocus={initialFocus} remember={!panel} cover={listCover} />
      {diagram.nodes.length === 0 && (
        <div className="empty-state loop-empty">
          <p>{t("loop.empty")}</p>
          {owner && (
            <>
              <button type="button" className="lg" onClick={addAndEdit}>{t("loop.newVariable")}</button>
              <p className="hint">{t("loop.emptyHint")}</p>
            </>
          )}
        </div>
      )}
      <DiagramHead className="diagram-head" frame={frame} headEl={headEl} phone={phone} tools={tools} showNotice={showNotice} mayLeave={mayLeave}
        onShowAll={() => view.current?.fit()} onToggleInfo={() => setInfoPanel((t) => (t ? null : activeIsVar ? "card" : "space"))}
        more={[
          ...(owner && !reviewing ? [{ label: t("loop.addVariable"), run: addAndEdit }] : []),
          { label: t("loop.loops"), run: () => setListOpen(true) },
        ]} />
      {connecting && (
        <div className="notice diagram-notice diagram-connect-note" role="status">
          {t("loop.connectHint")}
          <button type="button" className="link" onClick={() => setConnecting(null)}>{t("ui.cancel")}</button>
        </div>
      )}
      {notice && !connecting && <div className={`notice diagram-notice${notice.ok ? " ok" : " warn"}`} role="status">{notice.text}</div>}
      {owner && phone && active && !nodeEdit.editing && !connecting && !listOpen && !ai.open && (
        <div className="diagram-phone-bar" role="toolbar" aria-label={activeIsVar ? t("loop.variable") : t("loop.link")}>
          {activeIsVar ? (
            <>
              <button type="button" onClick={() => addNextAndEdit(active)}>{t("loop.next")}</button>
              <button type="button" onClick={startConnect} disabled={pickedVars.length !== 1}>{t("loop.linkTo")}</button>
              <button type="button" onClick={() => nodeEdit.start(active, "end")}>{t("diagram.edit")}</button>
              <button type="button" onClick={() => remove()}>{t("ui.delete")}</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => sign(signOf === "-" ? "+" : "-")}>{t("loop.toggleSign")}</button>
              <button type="button" aria-pressed={allDelayed} onClick={toggleDelay}>{t("loop.delay")}</button>
              <button type="button" onClick={reverse}>{t("loop.reverse")}</button>
              <button type="button" onClick={() => remove()}>{t("ui.delete")}</button>
            </>
          )}
        </div>
      )}
      {listOpen && (
        <div ref={dockLeaves} className={`diagram-dock${drawer ? " drawer" : ""}`}>
          <LoopList diagram={diagram} loops={loops} more={found.more} names={names} hidden={hidden} lit={litShown} onLight={light}
            owner={owner} drawer={drawer} onRename={(k, name) => note(k, { name })} onHide={(k, h) => note(k, { hidden: h })}
            onClose={() => { setListOpen(false); focusView(); }} />
        </div>
      )}
      {owner && ai.render({
        selectedNote: shown.length > 0 ? t("loop.agentSelected", { n: shown.length }) : null,
        context: () => ({ selected: shownRef.current }),
        // the server reads the diagram as it is saved: what was changed here goes first
        beforeSend: async () => {
          nodeEdit.finish();
          await flushAll(false);
          return queue?.hasUnsaved() ? t("loop.agentUnsaved") : null;
        },
        onShow: showAgentJob,
      })}
      <DiagramDialogs frame={frame} watch={watch} refreshKey={sync.lastSavedAt} infoTab={infoPanel} onInfoTab={setInfoPanel}
        elementId={shown.length === 1 && activeIsVar ? active : null} words={{ tab: t("loop.infoTab"), pick: t("loop.infoPick") }}
        onOpenSummary={(s) => void openSummary(s, s.id)} onOpenResult={(target) => void openSearchResult(target)} />
    </div>
  );
}
