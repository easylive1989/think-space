import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { rightDock } from "../shell/ask-launch";
import type { CardPlacement, ElementSummary, RelationsResult } from "@think/shared";
import { api, ApiError } from "../api/client";
import { summaryPlace } from "../search/SearchResults";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { Segmented } from "../ui/Segmented";
import { confirmFirst } from "../ui/confirm";

export type InfoTab = "card" | "space";

function Item({ summary, onOpen }: { summary: ElementSummary; onOpen(s: ElementSummary): void }) {
  if (summary.status === "deleted") return <li className="relation muted">{t("canvas.deletedContent")}</li>;
  if (summary.status === "private") return <li className="relation muted">{t("canvas.privateContent")}</li>;
  return (
    <li className="relation">
      <button className="link" onClick={() => onOpen(summary)}>{summary.label}</button>
      <span className="relation-space">{summaryPlace(summary)}</span>
    </li>
  );
}

function Section({ title, items, onOpen }: { title: string; items: ElementSummary[]; onOpen(s: ElementSummary): void }) {
  return (
    <section>
      <h3>{title} <span className="count">{items.length}</span></h3>
      {items.length === 0 ? <p className="muted">{t("canvas.none")}</p>
        : <ul>{items.map((s) => <Item key={s.id} summary={s} onOpen={onOpen} />)}</ul>}
    </section>
  );
}

const LOADING = <Loading size="sm" />;
const FAILED = <p className="error">{t("canvas.loadFailed")}</p>;

/** where else a shared card is, to go to; the owner can also make this space's copy its own again */
function Shared({ placements = [], onGo, onUnshare, sectionRef }: {
  placements?: CardPlacement[]; onGo(p: CardPlacement): void; onUnshare?: () => void; sectionRef: Ref<HTMLElement>;
}) {
  const unshare = async () => {
    if (await confirmFirst(t("canvas.unshareConfirm"), t("canvas.unshare"))) onUnshare?.();
  };
  return (
    <section ref={sectionRef} className="info-shared">
      <h3>{t("canvas.shared")}{" "}<span className="count">{placements.length}</span></h3>
      {placements.length === 0 ? <p className="muted">{t("canvas.onlyHere")}</p> : (
        <>
          <p className="muted">{t("canvas.sharedElsewhere", { n: placements.length })}</p>
          <ul>
            {placements.map((p) => (
              <li key={p.id} className="relation"><button className="link" onClick={() => onGo(p)}>{p.spaceName}</button></li>
            ))}
          </ul>
          {onUnshare && <button className="shared-card-unshare" onClick={unshare}>{t("canvas.unshare")}</button>}
        </>
      )}
    </section>
  );
}

type CardLoad = { state: "loading" } | { state: "missing" } | { state: "error" } | { state: "ready"; rel: RelationsResult };

function CardInfo(props: {
  elementId: string; refreshKey: unknown; shareable: boolean; placements?: CardPlacement[]; scrollToShared?: number; arrows: boolean;
  onOpen(s: ElementSummary): void; onGo(p: CardPlacement): void; onUnshare?: () => void;
}) {
  const [load, setLoad] = useState<CardLoad>({ state: "loading" });
  const shared = useRef<HTMLElement>(null);
  const loaded = load.state !== "loading";
  // opened from the card's 共 N 個 space, that is what was asked about: once the sections above it are in, it may be
  // below the fold
  useLayoutEffect(() => {
    if (props.scrollToShared && loaded) shared.current?.scrollIntoView?.({ block: "nearest" });
  }, [props.scrollToShared, loaded]);
  useEffect(() => {
    let alive = true;
    api.relations(props.elementId).then(
      (rel) => { if (alive) setLoad({ state: "ready", rel }); },
      (err) => { if (alive) setLoad(err instanceof ApiError && err.status === 404 ? { state: "missing" } : { state: "error" }); },
    );
    return () => { alive = false; };
  }, [props.elementId, props.refreshKey]);

  return (
    <>
      {load.state === "loading" && LOADING}
      {load.state === "missing" && <p className="muted">{t("canvas.notSaved")}</p>}
      {load.state === "error" && FAILED}
      {load.state === "ready" && (
        <>
          <Section title={t("canvas.mentionedByTab")} items={load.rel.mentionedBy} onOpen={props.onOpen} />
          <Section title={t("canvas.mentionsTab")} items={load.rel.mentions} onOpen={props.onOpen} />
          {props.arrows && <Section title={t("canvas.arrowsTab")} items={load.rel.arrows} onOpen={props.onOpen} />}
        </>
      )}
      {/* known here already (shared-cards.ts), so it does not wait for the rest; cards and embeds only */}
      {props.shareable && <Shared placements={props.placements} onGo={props.onGo} onUnshare={props.onUnshare} sectionRef={shared} />}
    </>
  );
}

type SpaceLoad = { state: "loading" } | { state: "error" } | { state: "ready"; items: ElementSummary[] };

/** the cards, here or in other spaces, and the articles that mention this whole space */
function SpaceInfo(props: { spaceId: string; refreshKey: unknown; onOpen(s: ElementSummary): void }) {
  const [load, setLoad] = useState<SpaceLoad>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    api.mentionedBy(props.spaceId).then(
      (items) => { if (alive) setLoad({ state: "ready", items }); },
      () => { if (alive) setLoad({ state: "error" }); },
    );
    return () => { alive = false; };
  }, [props.spaceId, props.refreshKey]);

  if (load.state === "loading") return LOADING;
  if (load.state === "error") return FAILED;
  return <Section title={t("canvas.mentionedByTab")} items={load.items} onOpen={props.onOpen} />;
}

/** what a board's items are called: a free board's cards, a mind map's nodes (which have no arrows) */
export interface InfoItems { tab: string; pick: string; arrows: boolean }
const CARDS: InfoItems = { tab: t("canvas.thisCard"), pick: t("canvas.pickCard"), arrows: true };

/**
 * The canvas's one panel for how things connect (the owner's): the selected card's 被提到, 提到, 箭頭 and 共用, or
 * what mentions the whole space. Each tab loads when shown, and again after every save (refreshKey).
 */
export function InfoPanel(props: {
  tab: InfoTab;
  onTab(tab: InfoTab): void;
  /** the one selected element; null when none, or several, are selected */
  elementId: string | null;
  /** the selected element can be in several spaces (a card or an embed): it has a 共用 section */
  shareable: boolean;
  /** the selected card's copies in other spaces; absent when it is in this space only */
  placements?: CardPlacement[];
  /** set anew each time a card's 共 N 個 space opens the panel: brings its 共用 into view */
  scrollToShared?: number;
  spaceId: string;
  refreshKey: unknown;
  onOpen(s: ElementSummary): void;
  onGo(p: CardPlacement): void;
  /** absent while the canvas is read-only */
  onUnshare?: () => void;
  onClose(): void;
  /**
   * what sits above it, at the top right: "row", the search and 資訊 buttons in the top row; "stacked", those
   * buttons a row lower (narrow screens); "phone", that row with the selection's settings under it
   */
  under: "row" | "stacked" | "phone";
  items?: InfoItems;
}) {
  const id = useId();
  // closing it from the keyboard puts focus back on what opened it (the 資訊 button), not on the page's <body>
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = () => {
    const inside = document.activeElement?.closest(".info-panel") != null;
    props.onClose();
    if (inside && opener?.isConnected && opener !== document.body) opener.focus();
  };
  const items = props.items ?? CARDS;
  const TABS: { id: InfoTab; label: string }[] = [{ id: "card", label: items.tab }, { id: "space", label: t("canvas.thisBoard") }];
  const tabKeys = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = TABS[(TABS.findIndex((tab) => tab.id === props.tab) + 1) % TABS.length]!;
    props.onTab(next.id);
    document.getElementById(`${id}-${next.id}`)?.focus();
  };
  const keys = (e: KeyboardEvent) => {
    // Excalidraw listens to the whole document: Delete on a button here would remove the selected card
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); }
  };
  return (
    <aside ref={rightDock} className={`relations-panel info-panel under-${props.under}`} aria-label={t("canvas.info")} onKeyDown={keys} onKeyUp={(e) => e.stopPropagation()}>
      <header>
        <strong>{t("canvas.info")}</strong>
        <button className="link" onClick={close}>{t("ui.close")}</button>
      </header>
      <Segmented className="side-tabs" role="tablist" aria-label={t("canvas.info")} onKeyDown={tabKeys}>
        {TABS.map((tab) => (
          <button key={tab.id} id={`${id}-${tab.id}`} type="button" role="tab" aria-selected={props.tab === tab.id} aria-controls={`${id}-panel`}
            tabIndex={props.tab === tab.id ? 0 : -1} className={props.tab === tab.id ? "active" : undefined}
            onClick={() => props.onTab(tab.id)}>{tab.label}</button>
        ))}
      </Segmented>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${props.tab}`}>
        {props.tab === "space" ? <SpaceInfo spaceId={props.spaceId} refreshKey={props.refreshKey} onOpen={props.onOpen} />
          : props.elementId === null ? <p className="muted">{items.pick}</p>
          : <CardInfo key={props.elementId} elementId={props.elementId} refreshKey={props.refreshKey} shareable={props.shareable}
              placements={props.placements} scrollToShared={props.scrollToShared} arrows={items.arrows} onOpen={props.onOpen} onGo={props.onGo} onUnshare={props.onUnshare} />}
      </div>
    </aside>
  );
}
