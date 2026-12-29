import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { openAsk, useAskLaunch, useAskPlace, useAskPlaceNone } from "../shell/ask-launch";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { Excalidraw, CaptureUpdateAction, Footer, MainMenu, newElementWith, useDevice, useHandleLibrary } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import type { ClipboardData } from "@excalidraw/excalidraw/clipboard";
import type { ExcalidrawElement, NonDeleted, ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types";
import {
  DEFAULT_CARD_FONT_SIZE, defaultCardAlign, parseEmbedUrl, plainSticky, type CardPlacement, type CardTextAlign, type CardVerticalAlign,
  type ElementSummary, type HighlightColor, type HighlightItem, type SpaceGroupRecord, type SpaceRecord, type SpaceTargetSummary,
  fitsKind, onlyHeld, withCardTitle, NEW_SHAPE_APP_STATE,
} from "@think/shared";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { openInSafari } from "../ui/home-screen-links";
import { useNoFocusZoom } from "../ui/no-focus-zoom";
import { CardView } from "../cards/CardView";
import { editingCard } from "../cards/card-store";
import { mentionResolver } from "../cards/mention-resolver";
import { copyBoardLink } from "../diagram/board-page";
import { articleOf, boardOf, pageOf, CARD_LINK_PREFIX, cardData, filesForScene, fromRecord, hasForeignImage, isCard, isEmbed, sortForScene, type CardKind } from "../canvas/element-mapping";
import { newArticleCard, newBoardCard, newCard, newEmbed } from "../canvas/new-card";
import { EmbedView } from "../canvas/EmbedView";
import { ArticleCardView } from "../canvas/ArticleCardView";
import { BoardCardView } from "../canvas/BoardCardView";
import { PageCardView } from "../canvas/PageCardView";
import { EmbedDialog } from "../canvas/EmbedDialog";
import { createLibraryAdapter, libraryReturnUrl } from "../canvas/library";
import { createSaveQueue, type SaveQueue, type SaveQueueState } from "../canvas/save-queue";
import { createRevisionWatch } from "../canvas/revision-watch";
import { saveSpaceChange } from "../canvas/space-save";
import { CanvasCardBar, CanvasNav, CanvasToolbar } from "../canvas/CanvasToolbar";
import { InfoPanel, type InfoTab } from "../canvas/InfoPanel";
import { CardSettingsPanel } from "../canvas/CardSettings";
import { createPanelHost } from "../canvas/panel-host";
import { SyncLight } from "../shell/SyncLight";
import { reportSave } from "../shell/sync-state";
import { boardEdited } from "../shell/seen";
import { createSharedCards } from "../canvas/shared-cards";
import { remoteCardUpdate } from "../canvas/remote-cards";
import { remoteElementUpdate, type RemoteCounts } from "../canvas/remote-elements";
import { SharedBadge } from "../canvas/SharedBadge";
import { copiedQuotesAsStickies, createQuoteCards } from "../canvas/quote-cards";
import { withoutBoardsOfItself } from "../canvas/board-cards";
import { highlightSource } from "../highlights/highlight-source";
import { HighlightDialog } from "../highlights/HighlightDialog";
import { useAgent, type AgentWrote } from "../ai/use-agent";
import { useBoardReview } from "../ai/use-board-review";
import ProposalPreview from "../canvas/ProposalPreview";
import type { AgentJob } from "@think/shared";

/** AI 生成's panel: loaded only when it is opened */
/** a write of AI 生成 another canvas is busy with is read again this often, a few times */
const AGENT_RETRY_MS = 3000;
const AGENT_RETRIES = 5;
import { SearchDialog } from "../search/SearchDialog";
import { setLeaveGuard, type Leaving } from "../shell/leave-guard";
import { onSearchRequest } from "../shell/search-event";
import { resultTarget, summaryTarget, followTarget, type SearchTarget } from "../search/SearchResults";
import { isQuotaFull, QUOTA_FULL } from "../api/quota";
import { EditSpaceDialog, type SpacePatch } from "./EditSpaceDialog";
import { trialSaveNote } from "../trial/save-note";
import { Loading } from "../ui/Loading";
import type { SpaceElements } from "./space-load";
import type { BoardPanel, PanelBoardControl } from "../space-panel/board-panel";
import { drainInBackground } from "../save/drain";
import { confirmLosingRefused } from "../save/confirm-refused";
import { excalidrawLang } from "../i18n/locale";
import { keepNow, keptOf } from "../ui/kept";
import { BACK, backTo } from "../shell/places";
import { t } from "../i18n";
import { spaceKindName } from "../i18n/names";
import { confirmFirst } from "../ui/confirm";
import { leaving } from "../ui/leaving";

/** a free board as the canvas starts from */
interface Loaded {
  space: SpaceRecord; elements: ExcalidrawElement[]; serverVersions: Record<string, number>; revision: number;
  cardRevision: number; sharedCards: Record<string, CardPlacement[]>;
  /** the highlights' cards here (by element id): the highlight each shows; the owner's alone */
  quoteCards: Record<string, string>;
}

/** cards, and the web pages and videos EmbedView shows; one function for the canvas's lifetime (P1) */
/** what a trial's board says when an image is dropped or pasted on it (the trial keeps no files) */

/** what of the page stays in sight and reach while a proposal is looked at (styles.css hides the rest) */
const REVIEW_SHOWN = ".canvas-preview, .diagram-review, .agent-dock, .toast, .canvas-stale, dialog";
/** how wide the board is for the proposal's bar to stand beside the AI panel */
const validateEmbeddable = (link: string) => link.startsWith(CARD_LINK_PREFIX) || parseEmbedUrl(link) !== null;
/** cards carry an internal thinkspace:// link; Excalidraw's link icon must not open it. Another site's, in the home-screen app, opens in Safari */
const onLinkOpen: NonNullable<ExcalidrawProps["onLinkOpen"]> = (el, event) => {
  if (isCard(el) || (el.link && openInSafari(el.link))) event.preventDefault();
};

/** wide enough for the space's own controls to share Excalidraw's top row with its 516px tool island */
const ROW_QUERY = "(min-width: 1280px)";

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
}

/** says whether Excalidraw shows its phone layout, which has no footer for the card bar; rendered inside it */
function ExcalidrawPhone({ onChange }: { onChange(phone: boolean): void }) {
  const phone = useDevice().editor.isMobile;
  // before paint, so no frame goes by with neither the card bar nor the buttons that stand in for it
  useLayoutEffect(() => onChange(phone), [phone, onChange]);
  return null;
}

const loaded = ({ space, elements, revision, cardRevision, sharedCards }: SpaceElements): Loaded => ({
  space, elements: sortForScene(elements.filter((e) => fitsKind(e.kind, e.data)).map(fromRecord)), revision, cardRevision, sharedCards: sharedCards ?? {},
  serverVersions: Object.fromEntries(elements.map((e) => [e.id, e.version])),
  quoteCards: Object.fromEntries(elements.flatMap((e) => (e.kind === "quote" && e.cardId ? [[e.id, e.cardId]] : []))),
});

/** a free board's page, its elements already read (pages/SpaceRoute.tsx) */
export function FreeBoardPage({ data }: { data: SpaceElements }) {
  return <SpaceCanvas data={data} />;
}

/**
 * a free board's canvas, its elements already read (pages/board-load.ts): the page's whole screen, or the panel's
 * beside what is read (see BoardPanel)
 */
export function SpaceCanvas({ data, panel }: { data: SpaceElements; panel?: BoardPanel }) {
  const [load] = useState(() => loaded(data));
  // the canvas wires its save safeguards on mount, so it must know for sure whether this is the owner
  const { loading: authLoading } = useAuth();
  // a card's small text would have iOS zoom the page in as it is edited, and stay zoomed in after
  useNoFocusZoom();

  if (authLoading) return <Loading />;
  // only a free board opens here (each other kind has its own editor; one that has none yet is opened as a page)
  if (load.space.kind) {
    return (
      <div className="page">
        <p className="empty-note">{t("canvas.otherKind", { kind: spaceKindName(load.space.kind) })}</p>
        <a className="button-link sm" href={`/s/${encodeURIComponent(load.space.id)}`} target="_blank" rel="noopener">{t("panel.openTab")}</a>
      </div>
    );
  }
  return (
    <Canvas key={load.space.id} space={load.space} initial={load.elements} serverVersions={load.serverVersions} revision={load.revision}
      cardRevision={load.cardRevision} sharedCards={load.sharedCards} quoteCards={load.quoteCards} panel={panel} />
  );
}

/** changes refused because they were changed elsewhere are lost on leaving; the user says whether that is fine */
async function confirmLosingConflicts(queue: SaveQueue): Promise<boolean> {
  const n = queue.lostChanges();
  return n === 0 || (await confirmFirst(t("canvas.remoteLeave", { n }), t("ui.leave")));
}

/** the selected cards' alignment for the toolbar: each "mixed" when they differ, null when no card is selected */
/** of these ids, the elements on the canvas worth selecting: not deleted, and not the words bound in a shape or arrow */
function agentShown(excalidraw: ExcalidrawImperativeAPI, ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  return excalidraw.getSceneElements().filter((el) => wanted.has(el.id) && !(el.type === "text" && el.containerId)).map((el) => el.id);
}

function selectedAlign(elements: readonly ExcalidrawElement[]) {
  const aligns = elements.flatMap((el) => {
    const card = cardData(el);
    // a highlight's card has its highlight's look alone
    return card && card.kind !== "quote" ? [{ ...defaultCardAlign(), ...(card.textAlign ? { textAlign: card.textAlign } : {}), ...(card.verticalAlign ? { verticalAlign: card.verticalAlign } : {}) }] : [];
  });
  if (aligns.length === 0) return null;
  const same = <K extends "textAlign" | "verticalAlign">(key: K) => aligns.every((a) => a[key] === aligns[0]![key]) ? aligns[0]![key] : "mixed" as const;
  return { textAlign: same("textAlign"), verticalAlign: same("verticalAlign") };
}

/** a sticky note's paper */
function withStickyColor(el: ExcalidrawElement, color: string): ExcalidrawElement {
  return newElementWith(el, { backgroundColor: color });
}

/** where a board was left, as Excalidraw says it */
type LeftAt = Pick<ReturnType<ExcalidrawImperativeAPI["getAppState"]>, "scrollX" | "scrollY" | "zoom">;

function Canvas({ space, initial, serverVersions, revision, cardRevision, sharedCards, quoteCards, panel }: {
  space: SpaceRecord; initial: ExcalidrawElement[]; serverVersions: Record<string, number>; revision: number;
  cardRevision: number; sharedCards: Record<string, CardPlacement[]>; quoteCards: Record<string, string>; panel?: BoardPanel;
}) {
  const { owner } = useAuth();
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  /** the same, for the library, which starts once Excalidraw is there */
  const [excalidrawApi, setExcalidrawApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [libraryAdapter] = useState(() => createLibraryAdapter());
  // the owner's library, kept on the server; also takes in what 「Add to Excalidraw」 sends back (#addLibrary=…).
  // A visitor's canvas has no library, and asks nothing about it
  useHandleLibrary(owner ? { excalidrawAPI: excalidrawApi, adapter: libraryAdapter } : { excalidrawAPI: null });
  const wrapRef = useRef<HTMLDivElement>(null);
  const [, navigate] = useLocation();
  const [saveState, setSaveState] = useState<SaveQueueState>({ status: "saved", lastSavedAt: null });
  const [stickySelected, setStickySelected] = useState(false);
  /** how many elements are selected (what goes with a message to AI 生成) */
  const [selectedCount, setSelectedCount] = useState(0);
  /** the selected cards' font size, for the size buttons; null when no card is selected */
  const [cardFontSize, setCardFontSize] = useState<number | "mixed" | null>(null);
  const [cardAlign, setCardAlign] = useState<{ textAlign: CardTextAlign | "mixed"; verticalAlign: CardVerticalAlign | "mixed" } | null>(null);
  /** the one selected element, for the relations panel */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** the selected element is a card or an embed, which can be in several spaces */
  const [selectedShareable, setSelectedShareable] = useState(false);
  /** the info panel, open at one of its tabs; shared: a card's 共 N 個 space opened it, at that card (a new nonce each time) */
  const [infoPanel, setInfoPanel] = useState<{ tab: InfoTab; shared?: { id: string; nonce: number } } | null>(null);
  const [searching, setSearching] = useState(false);
  /** the shared cards here and their other spaces; badges read it themselves (P1) */
  const [shared] = useState(() => createSharedCards(sharedCards));
  /** the selected card's copies in other spaces, for the info panel */
  const selectedPlacements = useSyncExternalStore(shared.subscribe, () => (selectedId ? shared.get(selectedId) : undefined));
  /** the highlights' cards here, which only the server makes: any other is a copy, made a sticky note at once */
  const [quotes] = useState(() => createQuoteCards(quoteCards));
  /** the one selected highlight's card, and its highlight once read (for its version, and what can be done with it) */
  const [selectedQuote, setSelectedQuote] = useState<{ id: string; color: HighlightColor; item?: HighlightItem } | null>(null);
  /** the one selected image and its title, for the title field */
  const [selectedImage, setSelectedImage] = useState<{ id: string; title: string } | null>(null);
  /** the one selected embed and its title, for the title field */
  const [selectedEmbed, setSelectedEmbed] = useState<{ id: string; title: string } | null>(null);
  const [embedding, setEmbedding] = useState(false);
  /** the 畫線 dialog is open (finding a highlight to put here, or typing a new one in) */
  const [highlighting, setHighlighting] = useState(false);
  // AI is 問 AI's dialog (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md): the page lends it this board
  const aiOpen = useAskLaunch().open;
  /** a conversation of this board's, shown in the dialog (none: a new one, on this board) */
  const openAiRef = useRef((_threadId?: string) => {});
  /** Excalidraw's phone layout: it has no footer, so the card buttons open from our ＋ (CanvasAddMenu) */
  const [excalidrawPhone, setExcalidrawPhone] = useState(false);
  /** where the selection's settings go in Excalidraw's own panel (not on a phone, which has none) */
  const [panelHost] = useState(createPanelHost);
  /** only cards are selected: Excalidraw's settings for their thin frame fold under 外框, open or not (for the visit) */
  const [cardsOnly, setCardsOnly] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** a notice that reports something done rather than something wrong */
  const [noticeOk, setNoticeOk] = useState(false);
  const noticeTimer = useRef<number | undefined>(undefined);
  const showNotice = (text: string, ok = false) => {
    setNotice(text);
    setNoticeOk(ok);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 6000);
  };
  const readOnly = !owner;
  /**
   * AI 生成 (docs/superpowers/specs/2026-11-25-ai-agent-design.md 4.3): the agent writes the space on the server; each
   * write (and each undo) is put on the canvas as it lands, and with the panel closed a toast says what it did
   */
  const [aiToast, setAiToast] = useState<{ job: AgentJob; text: string } | null>(null);
  const aiToastTimer = useRef<number | undefined>(undefined);
  const agentWrote = useRef<(w: AgentWrote) => Promise<void>>(async () => {});
  const agent = useAgent("space", space.id, { open: aiOpen, off: readOnly || __TRIAL__, onWrote: (w) => agentWrote.current(w), first: null });
  // the navigation's light is the only place the save state shows (a visitor saves nothing)
  const saveKey = useId();
  useEffect(() => {
    if (owner) reportSave(saveKey, saveState);
  }, [owner, saveKey, saveState]);
  useEffect(() => () => reportSave(saveKey, null), [saveKey]);
  // the panel may be there already when Excalidraw switches from its phone layout, or the canvas stops being read-only
  useLayoutEffect(() => {
    if (!excalidrawPhone && !readOnly) panelHost.attach(wrapRef.current);
  }, [excalidrawPhone, readOnly, panelHost]);
  /** when this tab last saved; the info panel reads its links again after each save (only after: not when one starts) */
  const lastSavedRef = useRef<number | null>(null);
  if (saveState.status === "saved") lastSavedRef.current = saveState.lastSavedAt;
  const lastSavedAt = lastSavedRef.current;
  /** the space as the title shows it: the edit dialog changes its name and who can see it */
  const [info, setInfo] = useState(space);
  const [editingSpace, setEditingSpace] = useState(false);
  /** for the group's name before the space's; a visitor's space has no group */
  const [groups, setGroups] = useState<SpaceGroupRecord[]>([]);
  useEffect(() => {
    if (owner) api.listGroups().then(setGroups, () => {});
  }, [owner]);

  // someone else (the think CLI, another tab) changed this space after it loaded here
  const [stale, setStale] = useState(false);
  /** set once the user has agreed to leave, so the browser does not ask a second time */
  const leavingOnPurpose = useRef(false);
  /** brings shared cards another space rewrote up to date; set once the canvas exists (below) */
  const cardsChanged = useRef<() => Promise<boolean>>(async () => false);
  /** shows another writer's changes to these elements (set once the canvas exists, below) */
  /** whether AI 生成 wrote this revision (and it is shown now); set once the agent is (below) */
  const explainRef = useRef<(revision: number) => Promise<boolean | "later">>(async () => false);
  /** the newest revision another writer's changes were shown here at */
  const adopted = useRef(0);
  const pullRef = useRef<(ids: readonly string[], upTo?: number) => Promise<{ counts: RemoteCounts; shown: string[]; added: string[]; waiting: boolean } | null>>(async () => null);
  const [watch] = useState(() => createRevisionWatch({
    initialRevision: revision,
    initialCardRevision: cardRevision,
    fetchRevision: () => api.revision(space.id),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
    isHidden: () => document.hidden,
    onStale: () => setStale(true),
    onCardsChanged: () => cardsChanged.current(),
    explain: (revision) => explainRef.current(revision),
  }));
  useEffect(() => () => watch.dispose(), [watch]);

  const [queue] = useState<SaveQueue | null>(() => owner ? createSaveQueue({
    initial,
    serverVersions,
    onConflict: () => setStale(true),
    onSaveStart: () => { watch.ownSaveStarted(); boardEdited(space.id); },
    onSaved: (result) => watch.noteOwnSave(result.revision),
    onSaveFailed: () => watch.ownSaveFailed(),
    onRecognised: () => { watch.ownSaveStarted(); watch.noteOwnBump(); },
    readBack: async (ids) => (await (ids.length > 50 ? api.getElements(space.id) : api.elementsByIds(space.id, ids))).elements,
    save: (batch, opts) => api.saveElements(space.id, batch, opts),
    now: Date.now,
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
  }) : null);

  /** writes an open editor into the scene (closing it, or not), then sends everything */
  const flushAll = useCallback((keepalive: boolean, closeEditor = true) => {
    const excalidraw = apiRef.current;
    if (!queue || !excalidraw) return Promise.resolve();
    if (closeEditor) editingCard.commitActive();
    else editingCard.syncActive();
    const scene = excalidraw.getSceneElementsIncludingDeleted();
    // a torn-down Excalidraw reports an empty scene; that must not read as "everything deleted"
    if (scene.length > 0) queue.observe(scene);
    return queue.flushNow({ keepalive });
  }, [queue]);

  useEffect(() => {
    if (!queue) return;
    let lastSavedAt: number | null = null;
    const unsubscribe = queue.subscribe((s) => {
      setSaveState(s);
      // a save may have renamed a mentioned card; refresh labels (old ones stay visible meanwhile)
      if (s.status === "saved" && s.lastSavedAt !== lastSavedAt) { lastSavedAt = s.lastSavedAt; mentionResolver.invalidate(); }
    });
    const onHide = () => { void flushAll(true); };
    // only switching tabs: save, but leave the editor open for when the user comes back
    const onVisibility = () => { if (document.visibilityState === "hidden") void flushAll(true, false); };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leavingOnPurpose.current) return;
      if (queue.hasUnsaved() || queue.lostChanges() > 0 || queue.refusedChanges() > 0 || editingCard.get() !== null) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("beforeunload", onBeforeUnload);
      unsubscribe();
    };
  }, [flushAll, queue]);

  // a layout cleanup runs before Excalidraw (a child) unmounts, so its scene and an open editor are
  // still alive here; a passive effect cleanup would only see an empty scene and drop pending edits
  useLayoutEffect(() => () => {
    if (!queue) return;
    void flushAll(false).finally(() => {
      if (queue.hasUnsaved()) drainInBackground(queue);
      else queue.dispose();
    });
    editingCard.set(null);
  }, [flushAll, queue]);

  /** the edit dialog's save: renaming the space moves its revision on, so the watch hears of it */
  const saveSpace = (patch: SpacePatch) => saveSpaceChange(watch, info, () => api.updateSpace(space.id, patch));

  /** the space's own address, for the owner to open it elsewhere */
  const copyLink = () => copyBoardLink(space.id, showNotice);

  /** before leaving through the app (← or the ribbon): conflicts are not dropped unasked, and what is typed is sent */
  const mayLeaveCanvas = async (why: Leaving = "leave") => {
    const lostBefore = queue?.lostChanges() ?? 0;
    if (queue && !(await confirmLosingConflicts(queue))) return false;
    if (queue && (queue.hasUnsaved() || editingCard.get() !== null)) {
      await flushAll(false);
      if (queue.hasUnsaved() && !(await confirmFirst(why === "logout"
        ? t("diagram.logoutUnsaved")
        : t("diagram.leaveUnsaved"), t(why === "logout" ? "pages.logout" : "ui.leave")))) return false;
    }
    // the save just made may be the first to find that something was changed elsewhere
    if (queue && queue.lostChanges() > lostBefore && !(await confirmLosingConflicts(queue))) return false;
    return !queue || confirmLosingRefused(queue);
  };
  const leaveRef = useRef(mayLeaveCanvas);
  leaveRef.current = mayLeaveCanvas;
  useEffect(() => setLeaveGuard((why) => leaveRef.current(why)), []);
  // the ribbon's 搜尋 opens this canvas's own search, which can add a card here (in a panel, the page beside it has its own)
  const inPanel = !!panel;
  useEffect(() => (owner && !inPanel ? onSearchRequest(() => setSearching(true)) : undefined), [owner, inPanel]);
  /** what is pending saved first; then there, or (in a panel) wherever the panel opens it */
  const go = async (target: SearchTarget) => {
    if (!(await mayLeaveCanvas())) return;
    if (panel) panel.go(target);
    else followTarget(target, navigate);
  };
  const goBack = async () => { if (await mayLeaveCanvas()) navigate(backTo("/spaces"), { state: BACK }); };

  /** a card's words as edited; `typing`: still being typed, saved as they go and undone as one with what follows */
  const onCommit = useCallback((id: string, text: string, title?: string, typing = false) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    excalidraw.updateScene({
      elements: excalidraw.getSceneElementsIncludingDeleted().map((el) =>
        el.id === id ? newElementWith(el, { customData: withCardTitle({ ...el.customData, text }, title ?? el.customData?.title) }) : el),
      captureUpdate: typing ? CaptureUpdateAction.EVENTUALLY : CaptureUpdateAction.IMMEDIATELY,
    });
  }, []);

  /** fits the whole space on screen, never enlarging it past 100% */
  const showAll = useCallback(() => {
    const excalidraw = apiRef.current;
    excalidraw?.scrollToContent(excalidraw.getSceneElements(), { fitToViewport: true, viewportZoomFactor: 0.9, maxZoom: 1 });
  }, []);

  /** scrolls to an element of this space and selects it; false when it is not in the scene */
  const focusElement = useCallback((id: string) => {
    const excalidraw = apiRef.current;
    const target = excalidraw?.getSceneElements().find((el) => el.id === id);
    if (!excalidraw || !target) return false;
    excalidraw.scrollToContent(target, { fitToContent: true, animate: true });
    excalidraw.updateScene({ appState: { selectedElementIds: { [id]: true } } });
    return true;
  }, []);

  /** the element a panel shows first: undefined on a page of its own, null for the whole space */
  const panelFocus = useRef(panel ? panel.focus ?? null : undefined);
  /** the view it was left with, opened again while the site is open: back there, unless a place in it is asked for */
  const viewKey = `view:${space.id}`;
  const [opensAt] = useState(() => (panel || new URLSearchParams(window.location.search).has("focus") ? undefined : keptOf<LeftAt>(viewKey)));
  // not seen until it shows all of the board: it is drawn at 100% first
  const [fitted, setFitted] = useState(!!opensAt);
  const isPanel = !!panel;
  useLayoutEffect(() => () => {
    const s = apiRef.current?.getAppState();
    if (!isPanel && s && !s.isLoading) keepNow(viewKey, { scrollX: s.scrollX, scrollY: s.scrollY, zoom: s.zoom } satisfies LeftAt);
  }, [viewKey, isPanel]);
  const onExcalidrawApi = useCallback((a: ExcalidrawImperativeAPI) => {
    apiRef.current = a;
    setExcalidrawApi(a);
    // arriving from a mention in another space: /s/<space>?focus=<element> (in a panel, the panel says)
    const focus = panelFocus.current ?? (panelFocus.current === undefined ? new URLSearchParams(window.location.search).get("focus") : null);
    if (focus) {
      setFitted(true);
      requestAnimationFrame(() => focusElement(focus));
      if (panelFocus.current === undefined) history.replaceState(history.state, "", window.location.pathname);
    } else if (!opensAt) {
      // a space opens showing all of it (never enlarged past 100%); readers zoom in from there
      requestAnimationFrame(() => requestAnimationFrame(() => { showAll(); setFitted(true); }));
    }
  }, [focusElement, showAll, opensAt]);

  /** opens a mentioned or related element, here or in its own space; a shared card's copy here when it has one */
  const open = async (summary: ElementSummary | undefined, id: string) => {
    if (summary?.status === "ok") {
      const target = summaryTarget(summary, space.id);
      if (!("spaceId" in target) || target.spaceId !== space.id) {
        await go(target);
        return;
      }
      // a mention of this very space has nowhere to go
      if (target.elementId) focusElement(target.elementId);
      return;
    }
    if (!summary) focusElement(id);
  };
  /** a search result: a card here is brought into view, anything else opens after saving what is pending */
  const openSearchResult = async (target: SearchTarget) => {
    if ("spaceId" in target && target.spaceId === space.id) {
      if (target.elementId) focusElement(target.elementId);
      return;
    }
    await go(target);
  };

  // read through a ref so onMention, and with it renderEmbeddable, never changes identity (P1)
  const openRef = useRef(open);
  openRef.current = open;

  const onMention = useCallback((targetId: string) => {
    void openRef.current(mentionResolver.get(targetId), targetId);
  }, []);

  /** a card's 共 N 個 space: selects the card (as a click on it would) and shows where else it is */
  const openShared = useCallback((id: string) => {
    apiRef.current?.updateScene({ appState: { selectedElementIds: { [id]: true }, selectedGroupIds: {}, editingGroupId: null } });
    // at once: the panel must not first ask about whatever was selected before
    setSelectedId(id);
    setSelectedShareable(true);
    setInfoPanel({ tab: "card", shared: { id, nonce: Date.now() } });
  }, []);

  // stable unless read-only flips, so Excalidraw does not re-render every card (P1)
  const renderEmbeddable = useCallback((el: NonDeleted<ExcalidrawEmbeddableElement>) => {
    // cards first: they are most of a space, and this runs for each of them on every frame
    const data = cardData(el);
    const board = data ? undefined : boardOf(el);
    const article = data || board ? undefined : articleOf(el);
    const page = data || board || article ? undefined : pageOf(el);
    const view = data
      ? <CardView id={el.id} spaceId={space.id} data={data} color={plainSticky(el).backgroundColor} readOnly={readOnly} onCommit={onCommit} onMention={onMention} />
      : board ? <BoardCardView spaceId={board} onOpen={onMention} />
      : article ? <ArticleCardView articleId={article} onOpen={onMention} />
      : page ? <PageCardView page={page.page} title={page.title} cover={page.cover} />
      : isEmbed(el) ? <EmbedView url={el.link!} title={String(el.customData?.title ?? "")} /> : null;
    // a card shown in other spaces too says so in its corner
    return view && <>{view}<SharedBadge id={el.id} store={shared} onOpen={openShared} /></>;
  }, [readOnly, onCommit, onMention, space.id, shared, openShared]);

  /** a card taking the pointer itself (Excalidraw's active embeddable): its text is selected, and scrolled, there */
  const activate = (el: ExcalidrawElement) => {
    apiRef.current!.updateScene({
      appState: { activeEmbeddable: { element: el as never, state: "active" }, selectedElementIds: { [el.id]: true } },
    });
  };
  const startEditing = (el: ExcalidrawElement) => {
    activate(el);
    editingCard.set(el.id);
  };

  // a double click anywhere on a card opens its editor, whatever state Excalidraw is in (P1)
  const onDoubleClickCapture = (e: MouseEvent) => {
    const excalidraw = apiRef.current;
    // not through Excalidraw's own panels and bars (the selection's settings among them), nor our menus (a phone's ＋
    // floats over the cards), either
    // (nor in a proposal's preview: what is drawn there is not the board)
    if (readOnly || !excalidraw || (e.target as HTMLElement).closest(".card-editor, .App-menu, .menu, .canvas-preview")) return;
    const s = excalidraw.getAppState();
    const x = (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX;
    const y = (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY;
    // (a board, article or page card has nothing to type or read in: not one under the pointer)
    const hit = [...excalidraw.getSceneElements()].reverse().find((el) =>
      isCard(el) && !boardOf(el) && !articleOf(el) && !pageOf(el) && x >= el.x && x <= el.x + el.width && y >= el.y && y <= el.y + el.height);
    if (!hit) return;
    e.stopPropagation();
    // a highlight's card says what its highlight says: its settings change it, not typing; it only opens, to be read
    // (a long quote scrolls) and copied from
    if (cardData(hit)?.kind === "quote") activate(hit);
    else startEditing(hit);
  };

  // a panel is narrower than any window: its controls stack, under Excalidraw's tools
  const wideRow = useMediaQuery(ROW_QUERY) && !panel;
  /** 資訊: at the selected card when there is one, else at the whole space */
  const toggleInfo = useCallback(() => {
    const selected = Object.keys(apiRef.current?.getAppState().selectedElementIds ?? {}).length;
    setInfoPanel((open) => (open ? null : { tab: selected === 1 ? "card" : "space" }));
  }, []);
  const renderTopRight = useCallback(() => (
    <CanvasNav onSearch={owner ? () => setSearching(true) : undefined} onToggleInfo={owner ? toggleInfo : undefined} />
  ), [owner, toggleInfo]);
  // addCard is read through a ref, so Excalidraw's children keep one identity while the page re-renders (new ones
  // would re-render all of Excalidraw's UI; see onSceneChange)
  const addCardRef = useRef<(kind: CardKind) => void>(() => {});
  const excalidrawChildren = useMemo(() => (
    <>
      {/* visitors get no menu: its export and theme items are for the owner's own canvas */}
      {!owner && <MainMenu />}
      <ExcalidrawPhone onChange={setExcalidrawPhone} />
      {/* along the bottom, between zoom and help; Excalidraw leaves its footer out of the phone layout */}
      {!readOnly && (
        <Footer>
          <CanvasCardBar onAddSticky={() => addCardRef.current("sticky")}
            onAddEmbed={() => setEmbedding(true)}
            onHighlights={() => setHighlighting(true)} />
        </Footer>
      )}
    </>
  ), [owner, readOnly]);

  const addCard = (kind: CardKind) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const s = excalidraw.getAppState();
    const center = { x: s.width / 2 / s.zoom.value - s.scrollX, y: s.height / 2 / s.zoom.value - s.scrollY };
    const created = newCard(kind, center);
    excalidraw.updateScene({
      elements: [...excalidraw.getSceneElementsIncludingDeleted(), created],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    const inScene = excalidraw.getSceneElements().find((el) => el.id === created.id);
    if (inScene) startEditing(inScene);
  };
  addCardRef.current = addCard;

  const addEmbed = (embed: { url: string; title: string }) => {
    setEmbedding(false);
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const s = excalidraw.getAppState();
    const center = { x: s.width / 2 / s.zoom.value - s.scrollX, y: s.height / 2 / s.zoom.value - s.scrollY };
    const created = newEmbed(embed, center);
    excalidraw.updateScene({
      elements: [...excalidraw.getSceneElementsIncludingDeleted(), created],
      appState: { selectedElementIds: { [created.id]: true } },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };

  /** another space found by search, as a board card (白板卡) in the middle of the screen, selected; saved as any card */
  const addBoard = (spaceId: string) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const s = excalidraw.getAppState();
    const center = { x: s.width / 2 / s.zoom.value - s.scrollX, y: s.height / 2 / s.zoom.value - s.scrollY };
    const created = newBoardCard(spaceId, center);
    excalidraw.updateScene({
      elements: [...excalidraw.getSceneElementsIncludingDeleted(), created],
      appState: { selectedElementIds: { [created.id]: true } },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };
  /** the spaces this one shows a board card of, as the search opens */
  const boardsHere = () => new Set((apiRef.current?.getSceneElements() ?? []).flatMap((el) => boardOf(el) ?? []));

  /** an article found by search, as an article card (文章卡) in the middle of the screen, selected; saved as any card */
  const addArticle = (articleId: string) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const s = excalidraw.getAppState();
    const center = { x: s.width / 2 / s.zoom.value - s.scrollX, y: s.height / 2 / s.zoom.value - s.scrollY };
    const created = newArticleCard(articleId, center);
    excalidraw.updateScene({
      elements: [...excalidraw.getSceneElementsIncludingDeleted(), created],
      appState: { selectedElementIds: { [created.id]: true } },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };
  /** the articles this space shows an article card of, as the search opens */
  const articlesHere = () => new Set((apiRef.current?.getSceneElements() ?? []).flatMap((el) => articleOf(el) ?? []));

  /** a card found by search, shown here too as a copy of the same card, in the middle of the screen */
  const addHere = async (found: SpaceTargetSummary) => {
    const excalidraw = apiRef.current;
    if (!excalidraw || !queue) return;
    const s = excalidraw.getAppState();
    const center = { x: s.width / 2 / s.zoom.value - s.scrollX, y: s.height / 2 / s.zoom.value - s.scrollY };
    watch.ownSaveStarted();
    let placed: Awaited<ReturnType<typeof api.placeCard>>;
    try {
      placed = await api.placeCard(space.id, found.id, center);
    } catch (err) {
      watch.ownSaveFailed();
      showNotice(err instanceof ApiError && err.code === "already_in_space" ? t("canvas.cardAlready") : t("canvas.placeFailed"));
      return;
    }
    watch.noteOwnSave(placed.revision);
    const created = fromRecord(placed.element);
    // the server has it already: nothing to save
    queue.adopt([{ el: created, serverVersion: placed.element.version }]);
    // in z-order: at the end, an index the server gave below a deleted element's here would be renumbered (and saved)
    excalidraw.updateScene({
      elements: sortForScene([...excalidraw.getSceneElementsIncludingDeleted(), created]),
      appState: { selectedElementIds: { [created.id]: true } },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    const copies = found.placements ?? [{ id: found.id, spaceId: found.spaceId, spaceName: found.spaceName }];
    shared.set(created.id, copies.filter((p) => p.spaceId !== space.id));
    showNotice(t("canvas.placed"), true);
  };

  /** a highlight put into this space: a new card of it in the middle of the screen, selected */
  const placeHighlight = async ({ id, placements }: { id: string; placements: CardPlacement[] }): Promise<boolean> => {
    const excalidraw = apiRef.current;
    if (!excalidraw || !queue) return false;
    const s = excalidraw.getAppState();
    const center = { x: s.width / 2 / s.zoom.value - s.scrollX, y: s.height / 2 / s.zoom.value - s.scrollY };
    watch.ownSaveStarted();
    let placed: Awaited<ReturnType<typeof api.placeHighlight>>;
    try {
      placed = await api.placeHighlight(space.id, id, center);
    } catch (err) {
      watch.ownSaveFailed();
      showNotice(err instanceof ApiError && err.code === "already_in_space" ? t("canvas.highlightAlready")
        : err instanceof ApiError && err.status === 404 ? t("highlight.deleted") : t("canvas.highlightFailed"));
      return false;
    }
    watch.noteOwnSave(placed.revision);
    quotes.add(placed.element.id, id);
    const created = fromRecord(placed.element);
    // the server has it already: nothing to save
    queue.adopt([{ el: created, serverVersion: placed.element.version }]);
    // in z-order: at the end, an index the server gave below a deleted element's here would be renumbered (and saved)
    excalidraw.updateScene({
      elements: sortForScene([...excalidraw.getSceneElementsIncludingDeleted(), created]),
      appState: { selectedElementIds: { [created.id]: true } },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    shared.set(created.id, placements.filter((p) => p.spaceId !== space.id));
    showNotice(t("canvas.highlightPlaced"), true);
    return true;
  };
  const placeHighlightRef = useRef(placeHighlight);
  placeHighlightRef.current = placeHighlight;
  // the page beside a panel puts highlights in it (送到 space)
  const control = panel?.control;
  useEffect(() => {
    if (!control) return;
    const mine: PanelBoardControl = {
      ready: () => apiRef.current !== null,
      placeHighlight: (item) => placeHighlightRef.current({ id: item.highlight.id, placements: item.placements }),
      mayLeave: () => leaveRef.current(),
    };
    control.current = mine;
    return () => { if (control.current === mine) control.current = null; };
  }, [control]);

  const unshare = async (id: string) => {
    try {
      await api.unshareCard(space.id, id);
    } catch {
      showNotice(t("canvas.unshareFailed"));
      return;
    }
    shared.set(id, undefined);
    showNotice(t("canvas.unshared"), true);
  };

  /**
   * another space rewrote shared cards shown here: their new text and look replace what is shown (remote-cards.ts);
   * false when the cards could not be fetched, or one was busy here, so the watch asks again
   */
  cardsChanged.current = async () => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return false;
    let fresh: Awaited<ReturnType<typeof api.sharedCards>>;
    try {
      fresh = await api.sharedCards(space.id);
    } catch {
      return false;
    }
    const editing = editingCard.get();
    const { elements, changed, adopt, waiting } = remoteCardUpdate(excalidraw.getSceneElementsIncludingDeleted(), fresh.elements, {
      busy: (id) => id === editing || !!queue?.isUnsaved(id),
      stuck: (id) => !!queue?.isStuck(id),
      knownVersion: (id) => queue?.knownVersion(id),
    });
    queue?.adopt(adopt);
    if (changed.length > 0) {
      excalidraw.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
      // undoing an edit made here would write its old text over the other space's, and the server would take it
      // (the copy is based on the new version now): the undo history goes, as it would on a reload
      excalidraw.history.clear();
      mentionResolver.invalidate();
    }
    for (const rec of fresh.elements) shared.set(rec.id, fresh.sharedCards[rec.id]);
    return waiting.length === 0;
  };

  /**
   * another writer (AI 生成) changed these elements on the server: what it wrote replaces what is shown, added and
   * deleted ones too (remote-elements.ts), unless busy here; once all are shown, its revision is not someone else's
   * change. null when they could not be fetched
   */
  const pullElements = async (ids: readonly string[], upTo = Infinity): Promise<{ counts: RemoteCounts; shown: string[]; added: string[]; waiting: boolean } | null> => {
    const excalidraw = apiRef.current;
    if (!excalidraw || !ids.length) return null;
    let fresh: Awaited<ReturnType<typeof api.elementsByIds>>;
    try {
      fresh = await api.elementsByIds(space.id, ids);
    } catch {
      return null;
    }
    const editing = editingCard.get();
    const { elements, touched, added, adopt, waiting, counts } = remoteElementUpdate(excalidraw.getSceneElementsIncludingDeleted(), ids, fresh.elements, {
      busy: (id) => id === editing || !!queue?.isUnsaved(id),
      stuck: (id) => !!queue?.isStuck(id),
      knownVersion: (id) => queue?.knownVersion(id),
    });
    queue?.adopt(adopt);
    // before they are shown: a highlight's card not known here is taken for a copy of one, and made a sticky
    for (const rec of fresh.elements) if (rec.kind === "quote" && rec.cardId) quotes.add(rec.id, rec.cardId);
    if (touched.length > 0) {
      const files = filesForScene(touched.filter((el) => !el.isDeleted));
      if (files.length) excalidraw.addFiles(files);
      excalidraw.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
      // an undo here would write back over what the other writer did (as with shared cards): the history goes
      excalidraw.history.clear();
      mentionResolver.invalidate();
    }
    for (const rec of fresh.elements) if (rec.cardId) shared.set(rec.id, fresh.sharedCards[rec.id]);
    // the whiteboard as of what was asked for (anything newer is someone else's: their notice still shows)
    if (waiting.length === 0 && fresh.revision <= upTo) {
      watch.adoptRevision(fresh.revision);
      adopted.current = Math.max(adopted.current, fresh.revision);
    }
    return { counts, shown: touched.filter((el) => !el.isDeleted).map((el) => el.id), added: added.map((el) => el.id), waiting: waiting.length > 0 };
  };
  pullRef.current = pullElements;

  // a proposal looked at on the board (ProposalPreview): a canvas of its own over this one, which is left as it is
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const review = useBoardReview(agent, {
    // what is typed in a card ends and is saved first: the proposal is drawn over the board as the server has it
    before: async () => { await flushAll(false); return null; },
    left: () => gone.current,
    showNotice: (text) => showNotice(text),
    show: () => {},
    pageEl: wrapRef,
    canDecline: true,
  });
  const reviewing = review.proposal;
  // while it is looked at the board underneath is out of reach as well as out of sight: nothing in it takes the
  // keyboard or the pointer (Excalidraw shows some of its buttons whatever hides it), and what was being typed in a
  // card ends (the preview may open by itself, after a message)
  const isReviewing = !!reviewing;
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!isReviewing || !wrap) return;
    editingCard.commitActive();
    const under = [...wrap.children].filter((el) => !el.matches(REVIEW_SHOWN));
    for (const el of under) el.toggleAttribute("inert", true);
    const at = document.activeElement;
    if (at instanceof HTMLElement && under.some((el) => el.contains(at))) at.blur();
    return () => { for (const el of under) el.removeAttribute("inert"); };
  }, [isReviewing]);
  /** the board is looked at from where the preview was left: what was just looked at is what is seen */
  const leavePreview = useCallback((view: { scrollX: number; scrollY: number; zoom: number }) => {
    apiRef.current?.updateScene({ appState: { scrollX: view.scrollX, scrollY: view.scrollY, zoom: { value: view.zoom as never } }, captureUpdate: CaptureUpdateAction.NEVER });
  }, []);

  /** what a message wrote: on the canvas (retried while busy here), selected, and told in a toast when the panel is shut */
  agentWrote.current = async ({ job, undone }) => {
    const ids = [...new Set(job.changes.flatMap((c) => c.ids ?? []))];
    // the revision its writes left (an undo's is not kept: as before, the whiteboard as read then)
    const upTo = undone ? Infinity : Math.max(0, ...job.changes.map((c) => c.version));
    let pulled = await pullRef.current(ids, upTo);
    for (let i = 0; pulled?.waiting && i < AGENT_RETRIES; i++) {
      await new Promise((r) => window.setTimeout(r, AGENT_RETRY_MS));
      pulled = await pullRef.current(ids, upTo);
    }
    const excalidraw = apiRef.current;
    if (!pulled || !excalidraw) return;
    // what it added, or else what it changed (a card an arrow now reaches is not what it made)
    const shown = agentShown(excalidraw, pulled.added.length ? pulled.added : pulled.shown);
    if (!undone && shown.length && !editingCard.get() && !excalidraw.getAppState().editingTextElement) {
      excalidraw.updateScene({ appState: { selectedElementIds: Object.fromEntries(shown.map((id) => [id, true])) } });
    }
    if (aiOpenRef.current) return;
    const { added, changed, deleted } = pulled.counts;
    const did = [added && t("mind.added", { n: added }), changed && t("mind.changed", { n: changed }), deleted && t("mind.deleted", { n: deleted })].filter(Boolean).join(t("ui.listSep"));
    setAiToast({ job, text: undone ? t("diagram.undone") : did ? t("canvas.wrote", { did }) : t("canvas.wroteNone") });
    window.clearTimeout(aiToastTimer.current);
    aiToastTimer.current = window.setTimeout(() => setAiToast(null), 15_000);
  };
  // the space moved on: a message of AI 生成's (from another tab or device) may have done it
  explainRef.current = async (revision) => {
    // it may be this tab's own save, whose answer was lost: known once it is sent again
    if (queue?.awaitsAnswer()) return "later";
    if (readOnly || __TRIAL__) return false;
    await agent.recheck().catch(() => {});
    return adopted.current >= revision;
  };
  const aiOpenRef = useRef(aiOpen);
  aiOpenRef.current = aiOpen;
  /** 看改了哪裡: what a message wrote that is still here, selected and in view */
  const showAgentJob = (job: AgentJob) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const ids = agentShown(excalidraw, job.changes.flatMap((c) => c.ids ?? []));
    if (!ids.length) { showNotice(t("canvas.agentGone")); return; }
    const set = new Set(ids);
    excalidraw.updateScene({ appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])) } });
    excalidraw.scrollToContent(excalidraw.getSceneElements().filter((el) => set.has(el.id)), { fitToContent: true, animate: true });
  };

  openAiRef.current = (threadId) => openAsk(threadId, null, threadId ? { scope: "space", scopeId: space.id } : undefined);
  useAskPlaceNone(!panel && !(owner && !readOnly && !__TRIAL__) ? space.id : null);
  useAskPlace(owner && !readOnly && !__TRIAL__ && !panel ? {
    scope: "space", id: space.id, agent,
    selectedNote: selectedCount > 0 ? t("canvas.agentSelected", { n: selectedCount }) : null,
    context: () => {
      const excalidraw = apiRef.current;
      if (!excalidraw) return {};
      const st = excalidraw.getAppState();
      const z = st.zoom.value;
      return {
        selected: Object.entries(st.selectedElementIds).filter(([, on]) => on).map(([id]) => id),
        view: { x: -st.scrollX, y: -st.scrollY, width: st.width / z, height: st.height / z },
      };
    },
    // the server reads the space as it is saved: what was changed here goes first
    beforeSend: async () => { await flushAll(false, false); return null; },
    review: () => void review.open(),
    show: showAgentJob,
  } : null);

  // the selected highlight's card: its highlight, read once (its version, whether it was typed in, what it is from)
  const selectedQuoteId = selectedQuote?.id ?? null;
  useEffect(() => {
    const highlightId = selectedQuoteId && quotes.highlightOf(selectedQuoteId);
    if (!owner || !selectedQuoteId || !highlightId) return;
    let alive = true;
    api.getHighlight(highlightId).then(
      (item) => { if (alive) setSelectedQuote((q) => (q?.id === selectedQuoteId ? { ...q, item, color: item.highlight.color } : q)); },
      () => {},
    );
    return () => { alive = false; };
  }, [owner, selectedQuoteId, quotes]);

  /** the book or article the selected card's highlight is from, at the highlight when it was made there */
  const openHighlightSource = async () => {
    const target = selectedQuote?.item && highlightSource(selectedQuote.item);
    if (!target) return;
    await go(target);
  };
  // a highlight is changed and deleted on the card wall (/cards), not here: only where it is from
  const highlightSettings = owner && selectedQuote?.item && highlightSource(selectedQuote.item) ? {
    onOpenSource: () => void openHighlightSource(),
  } : undefined;

  /** another space's copy of a shared card, after saving what is pending here */
  const goToCopy = (p: CardPlacement) => go({ spaceId: p.spaceId, elementId: p.id });

  const setStickyColor = (color: string) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const selected = excalidraw.getAppState().selectedElementIds;
    excalidraw.updateScene({
      elements: excalidraw.getSceneElementsIncludingDeleted().map((el) =>
        selected[el.id] && cardData(el)?.kind === "sticky" ? withStickyColor(el, color) : el),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };

  const setFontSize = (size: number) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const selected = excalidraw.getAppState().selectedElementIds;
    excalidraw.updateScene({
      elements: excalidraw.getSceneElementsIncludingDeleted().map((el) => {
        const card = selected[el.id] ? cardData(el) : null;
        if (!card || card.kind === "quote") return el;
        const { fontSize: _, ...rest } = el.customData ?? {};
        return newElementWith(el, { customData: size === DEFAULT_CARD_FONT_SIZE ? rest : { ...rest, fontSize: size } });
      }),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    setCardFontSize(size);
  };

  /** sets one alignment of every selected card; a card's default is stored as no value, like the default font size */
  const setAlign = (change: { textAlign?: CardTextAlign; verticalAlign?: CardVerticalAlign }) => {
    const excalidraw = apiRef.current;
    if (!excalidraw) return;
    const selected = excalidraw.getAppState().selectedElementIds;
    const elements = excalidraw.getSceneElementsIncludingDeleted().map((el) => {
      const card = selected[el.id] ? cardData(el) : null;
      if (!card || card.kind === "quote") return el;
      const defaults = defaultCardAlign();
      const custom: Record<string, unknown> = { ...el.customData };
      for (const key of ["textAlign", "verticalAlign"] as const) {
        const value = change[key];
        if (value === undefined) continue;
        if (value === defaults[key]) delete custom[key];
        else custom[key] = value;
      }
      return newElementWith(el, { customData: custom });
    });
    excalidraw.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    setCardAlign(selectedAlign(elements.filter((el) => selected[el.id])));
  };

  const lastSelection = useRef("");
  // Excalidraw is given onSceneChange, which keeps one identity: with every prop unchanged it skips re-rendering, all
  // its UI included, when this page does (on each save status, while typing)
  const onChangeRef = useRef<typeof onChange>(() => {});
  const onSceneChange = useCallback<typeof onChange>((elements, appState) => onChangeRef.current(elements, appState), []);
  const onChange = (scene: readonly ExcalidrawElement[], appState: { selectedElementIds: Readonly<Record<string, true>>; openPopup?: string | null }) => {
    let elements = scene;
    // a highlight's card copied here (pasted, duplicated) is a sticky note before it is ever saved
    const copied = readOnly ? null : copiedQuotesAsStickies(scene, quotes);
    // and a board card (白板卡) of this space (pasted from another one) is never in it
    const kept = readOnly ? null : withoutBoardsOfItself(copied ?? scene, space.id);
    // nor is anything a canvas does not hold (a frame that loads a web page by itself, from a library or a paste)
    const held = onlyHeld(kept ?? copied ?? scene);
    if (copied || kept || held) {
      elements = held ?? kept ?? copied!;
      apiRef.current?.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    }
    queue?.observe(elements);
    const ids = Object.keys(appState.selectedElementIds);
    // Excalidraw has drawn its panel for the selection by now; a new one each time something is selected again
    if (ids.length > 0 && !readOnly && !excalidrawPhone && !panelHost.host.isConnected) panelHost.attach(wrapRef.current);
    // G and S open the colour pickers of 背景 and 筆畫, folded away for cards (styles.css): they would pop up from nowhere
    if (cardsOnly && !excalidrawPhone && (appState.openPopup === "elementBackground" || (appState.openPopup === "elementStroke" && !outlineOpen))) {
      apiRef.current?.updateScene({ appState: { openPopup: null } });
    }
    const key = ids.join(",");
    if (key === lastSelection.current) return;
    lastSelection.current = key;
    const selected = elements.filter((el) => appState.selectedElementIds[el.id]);
    const onlyCards = selected.length > 0 && selected.every(isCard);
    // Excalidraw's link popup would show our internal thinkspace:// link (P1)
    wrapRef.current?.classList.toggle("ts-card-selected", onlyCards);
    setCardsOnly(onlyCards);
    setStickySelected(selected.some((el) => cardData(el)?.kind === "sticky"));
    setSelectedCount(selected.length);
    const sizes = new Set(selected.flatMap((el) => { const c = cardData(el); return c && c.kind !== "quote" ? [c.fontSize ?? DEFAULT_CARD_FONT_SIZE] : []; }));
    setCardFontSize(sizes.size === 0 ? null : sizes.size === 1 ? [...sizes][0]! : "mixed");
    setCardAlign(selectedAlign(selected));
    setSelectedId(selected.length === 1 ? selected[0]!.id : null);
    const only = selected.length === 1 ? selected[0]! : null;
    setSelectedShareable(!!only && ((isCard(only) && !boardOf(only) && !articleOf(only) && !pageOf(only)) || isEmbed(only)));
    setSelectedImage(only?.type === "image" ? { id: only.id, title: String(only.customData?.title ?? "") } : null);
    setSelectedEmbed(only && isEmbed(only) ? { id: only.id, title: String(only.customData?.title ?? "") } : null);
    const quote = only ? cardData(only) : null;
    const next = only && quote?.kind === "quote" && quotes.highlightOf(only.id) ? { id: only.id, color: quote.color } : null;
    // the same card again keeps its highlight as read
    setSelectedQuote((q) => (next && q?.id === next.id ? (q.color === next.color ? q : { ...q, color: next.color }) : next));
  };
  onChangeRef.current = onChange;

  // 吸附至物件 starts on; set through initialData, not the prop, so the context menu can still turn it off. New shapes,
  // lines and text start in the board's own look (NEW_SHAPE_APP_STATE), which Excalidraw's panel can still change.
  const initialData = useMemo(() => ({
    elements: initial, files: Object.fromEntries(filesForScene(initial).map((f) => [f.id, f])),
    appState: { viewBackgroundColor: "#ffffff", objectsSnapModeEnabled: true, ...NEW_SHAPE_APP_STATE, ...opensAt }, scrollToContent: !opensAt,
  }), [initial, opensAt]);

  /** Excalidraw awaits this before inserting an image: the upload must succeed first (P7) */
  const uploadImage = useCallback(async (file: File) => {
    try {
      return (await api.uploadImage(file)).id;
    } catch (err) {
      const message = isQuotaFull(err) ? QUOTA_FULL : t("canvas.imageFailed");
      showNotice(message);
      // Excalidraw shows this message in its own error dialog
      throw new Error(message);
    }
  }, []);

  /** a pasted image must point at a file on this server; one copied from elsewhere would save as a broken image */
  const onPaste = useCallback((data: ClipboardData) => {
    if (data.elements && onlyHeld(data.elements)) {
      showNotice(t("canvas.pasteUnsupported"));
      return false;
    }
    if (!hasForeignImage(data.elements)) return true;
    showNotice(t("canvas.pasteImage"));
    return false;
  }, []);

  const setEmbedTitle = (title: string) => {
    const excalidraw = apiRef.current;
    if (!excalidraw || !selectedEmbed) return;
    excalidraw.updateScene({
      elements: excalidraw.getSceneElementsIncludingDeleted().map((el) =>
        el.id === selectedEmbed.id ? newElementWith(el, { customData: { ...el.customData, title: title.trim() } }) : el),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    setSelectedEmbed({ id: selectedEmbed.id, title: title.trim() });
  };

  const setImageTitle = (title: string) => {
    const excalidraw = apiRef.current;
    if (!excalidraw || !selectedImage) return;
    excalidraw.updateScene({
      elements: excalidraw.getSceneElementsIncludingDeleted().map((el) =>
        el.id === selectedImage.id ? newElementWith(el, { customData: { ...el.customData, title } }) : el),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    setSelectedImage({ id: selectedImage.id, title });
  };

  return (
    <div ref={wrapRef} className={`canvas-page${fitted ? "" : " fitting"}${panel ? " in-panel" : ""}${owner ? "" : " visitor"}${readOnly ? " readonly" : ""}${reviewing ? " reviewing" : ""}`} onDoubleClickCapture={onDoubleClickCapture}>
      <Excalidraw
        excalidrawAPI={onExcalidrawApi}
        initialData={initialData}
        langCode={excalidrawLang()}
        viewModeEnabled={readOnly}
        validateEmbeddable={validateEmbeddable}
        renderEmbeddable={renderEmbeddable}
        onLinkOpen={onLinkOpen}
        renderTopRightUI={readOnly || !wideRow ? undefined : renderTopRight}
        onChange={onSceneChange}
        generateIdForFile={uploadImage}
        onPaste={onPaste}
        libraryReturnUrl={libraryReturnUrl(window.location.origin, space.id)}
        UIOptions={{
          canvasActions: { loadScene: false, saveToActiveFile: false, clearCanvas: false },
        }}
      >
        {excalidrawChildren}
      </Excalidraw>
      <CanvasToolbar
        layout={readOnly || wideRow ? "row" : "stacked"}
        spaceName={info.name}
        groupName={owner ? groups.find((g) => g.id === info.groupId)?.name : undefined}
        onEditSpace={owner ? () => setEditingSpace(true) : undefined}
        // the trial shares nothing: its boards are in one browser
        onCopyLink={owner && !__TRIAL__ ? () => void copyLink() : undefined}
        onBack={owner && !panel ? () => void goBack() : undefined}
        status={owner ? <SyncLight placement="canvas" /> : null}
        canEdit={!readOnly}
        stickySelected={stickySelected}
        onAddSticky={() => addCard("sticky")}
        onAddEmbed={() => setEmbedding(true)}
        onColor={setStickyColor}
        cardFontSize={cardFontSize}
        onFontSize={setFontSize}
        cardAlign={cardAlign}
        onAlign={setAlign}
        // a visitor is shown the canvas alone: no relations, nor what mentions it
        // in the selection's settings, in Excalidraw's panel, while editing on a wider screen
        canShowRelations={owner && selectedId !== null && (readOnly || excalidrawPhone)}
        onToggleRelations={() => setInfoPanel((open) => (open?.tab === "card" ? null : { tab: "card" }))}
        onToggleInfo={owner ? toggleInfo : undefined}
        navInSlot={!readOnly && wideRow}
        cardBarInFooter={!excalidrawPhone}
       
        onHighlights={() => setHighlighting(true)}
        settingsInPanel={!excalidrawPhone}
        inPanel={!!panel}
        onSearch={owner ? () => setSearching(true) : undefined}
        onShowAll={showAll}
        onExportImage={owner ? () => apiRef.current?.updateScene({ appState: { openDialog: { name: "imageExport" } } }) : undefined}
        imageTitle={!readOnly && selectedImage ? selectedImage.title : null}
        onImageTitle={setImageTitle}
        embedTitle={!readOnly && selectedEmbed ? selectedEmbed.title : null}
        onEmbedTitle={setEmbedTitle}
        highlight={highlightSettings}
        notice={notice ?? (__TRIAL__ ? trialSaveNote(saveState) : null)}
        noticeOk={notice !== null && noticeOk}
      />
      {!readOnly && !excalidrawPhone && createPortal(
        <CardSettingsPanel stickySelected={stickySelected} onColor={setStickyColor} cardFontSize={cardFontSize} onFontSize={setFontSize}
          cardAlign={cardAlign} onAlign={setAlign}
          imageTitle={selectedImage?.title} onImageTitle={setImageTitle} embedTitle={selectedEmbed?.title} onEmbedTitle={setEmbedTitle}
          highlight={highlightSettings}
          relations={selectedId === null ? undefined : {
            elementId: selectedId, shareable: selectedShareable, placements: selectedPlacements, refreshKey: lastSavedAt,
            onOpen: () => setInfoPanel({ tab: "card" }),
          }}
          outline={cardsOnly ? { open: outlineOpen, onToggle: () => setOutlineOpen((o) => !o) } : undefined} />,
        panelHost.host,
      )}
      {editingSpace && (
        <EditSpaceDialog space={info} groups={groups} save={saveSpace} onClose={() => setEditingSpace(false)}
          onSaved={(saved) => { setInfo(saved); setEditingSpace(false); }} />
      )}
      {embedding && <EmbedDialog onClose={() => setEmbedding(false)} onSubmit={addEmbed} />}
      {highlighting && !readOnly && (
        <HighlightDialog spaceId={space.id} onClose={() => setHighlighting(false)}
          onPlace={(item) => void placeHighlight({ id: item.highlight.id, placements: item.placements })} />
      )}
      {searching && (
        <SearchDialog onClose={() => setSearching(false)} onOpen={(target) => void openSearchResult(target)}
          here={space.id} onAddHere={readOnly ? undefined : (found) => void addHere(found)}
          onAddHighlight={readOnly ? undefined : (found) => void placeHighlight(found)}
          onAddBoard={readOnly ? undefined : addBoard} boardsHere={readOnly ? undefined : boardsHere()}
          onAddArticle={readOnly ? undefined : addArticle} articlesHere={readOnly ? undefined : articlesHere()} />
      )}
      {stale && (
        <div className="canvas-stale" role="status">{t("canvas.newChanges")}<button onClick={async () => {
            if (queue && !(await confirmLosingConflicts(queue))) return;
            void flushAll(false).finally(() => {
              if (panel) { panel.reload(); return; }
              leavingOnPurpose.current = true;
              window.location.reload();
            });
          }}>{t("canvas.refresh")}</button>
        </div>
      )}
      {reviewing && apiRef.current && (
        <ProposalPreview key={`${reviewing.id}:${reviewing.updatedAt}`} spaceId={space.id} live={apiRef.current.getSceneElements()}
          view={{ scrollX: apiRef.current.getAppState().scrollX, scrollY: apiRef.current.getAppState().scrollY, zoom: apiRef.current.getAppState().zoom.value }}
          proposal={reviewing} current={review.step?.id ?? null} declined={review.steps.filter((step) => step.declined).map((step) => step.id)} validateEmbeddable={validateEmbeddable} onLeave={leavePreview}
          onPick={(id) => { const at = review.steps.findIndex((step) => step.id === id); if (at >= 0) review.pick(at); }} />
      )}
      {/* (beside the AI panel where there is room for both: else over its top) */}
      {review.bar("")}
      {aiToast && !aiOpen && (
        <div ref={leaving} className="toast ai-toast" role="status">
          {aiToast.text}
          {!aiToast.job.undone && aiToast.text !== t("diagram.undone") && (
            <button className="link" onClick={() => {
              const { job } = aiToast;
              setAiToast(null);
              agent.undo(job.id).catch(() => showNotice(t("canvas.undoStale")));
            }}>{t("diagram.undo")}</button>
          )}
          <button className="link" onClick={() => { setAiToast(null); openAiRef.current(aiToast.job.threadId); }}>{t("diagram.viewChat")}</button>
        </div>
      )}
      {!aiOpen && !aiToast && !reviewing && !agent.running && agent.waiting && (
        <div ref={leaving} className="toast ai-toast ai-waits" role="status">
          {t("diagram.aiProposes", { who: agent.waiting.source ?? t("proposals.ai"), n: agent.waiting.proposal.places })}
          <button className="link" onClick={() => void review.open()}>{t("ai.seeDiff")}</button>
          <button className="link" onClick={() => {
            openAiRef.current(agent.waiting?.threadId);
          }}>{t("reader.seeThread")}</button>
        </div>
      )}
      {/* the owner's: a visitor is shown the canvas alone */}
      {owner && infoPanel && (
        <InfoPanel
          tab={infoPanel.tab}
          onTab={(tab) => setInfoPanel({ tab })}
          elementId={selectedId}
          shareable={selectedShareable}
          placements={selectedPlacements}
          scrollToShared={infoPanel.shared?.id === selectedId ? infoPanel.shared.nonce : undefined}
          spaceId={space.id}
          refreshKey={lastSavedAt}
          // a related card on this board is selected here; one elsewhere opens as a mention would
          onOpen={(s) => void (s.status === "ok" ? openSearchResult(resultTarget(s, space.id)) : open(s, s.id))}
          onGo={(p) => void goToCopy(p)}
          // a highlight's card is its highlight's wherever it is: it cannot become this space's own
          onUnshare={readOnly || !selectedId || selectedQuote?.id === selectedId ? undefined : () => void unshare(selectedId)}
          onClose={() => setInfoPanel(null)}
          under={readOnly || wideRow ? "row" : excalidrawPhone ? "phone" : "stacked"}
        />
      )}
    </div>
  );
}
