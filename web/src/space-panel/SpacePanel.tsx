import { Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";
import { type ArticleListItem, type FolderRecord } from "@think/shared";
import { api } from "../api/client";
import { useAuth } from "../auth/auth";
import { lazyWithReload } from "../lazy-with-reload";
import { loadFreeBoard, loadLoopDiagram, loadMindMap, useBoardLoad } from "../pages/board-load";
import type { BoardPanel, PanelBoardControl } from "./board-panel";
import { panelArticleRoute, panelRoute } from "./panel-state";
import { PanelArticle } from "./PanelArticle";
import { Loading } from "../ui/Loading";
import { timeAgo } from "../ui/TimeAgo";
import { BoardIcon, Chevron, ExternalIcon, FoldIcon, NoteIcon } from "../reader/icons";
import { t } from "../i18n";
import { spaceKindName } from "../i18n/names";
import { Segmented } from "../ui/Segmented";
import { isImeKey } from "../ui/ime";

// each kind's editor, loaded once a board of that kind is opened in the panel: a mind map or a causal loop diagram brings no
// Excalidraw
const FreeBoard = lazyWithReload(() => loadFreeBoard().then((m) => ({ default: m.SpaceCanvas })));
const MindMap = lazyWithReload(() => loadMindMap().then((m) => ({ default: m.MindMapPage })));
const LoopDiagram = lazyWithReload(() => loadLoopDiagram().then((m) => ({ default: m.LoopDiagramPage })));

/** the article being read beside the panel: in the list, greyed out */
const NOT_HERE = "";

/**
 * A board or another article beside what is read: first the list (boards and articles, searched), then the
 * chosen board in the editor of its kind (a free board's whole canvas, a mind map), or the article, only read. What
 * a board opens goes through panelRoute (another board here, an article or a book beside it); what the article
 * mentions through panelArticleRoute (an article or a board here, the rest beside it).
 */
export function SpacePanel({ spaceId, articleId, reading = NOT_HERE, focus, onPick, onPickArticle, onClose, onPage, control }: {
  /** null (with no articleId): the list, to pick one */
  spaceId: string | null;
  /** an article shown instead of a board */
  articleId?: string;
  /** the article read beside the panel, which is not picked for it */
  reading?: string;
  /** the element shown first in it */
  focus?: string;
  /** a space chosen (null: back to the list), and the element to show in it */
  onPick(spaceId: string | null, focus?: string): void;
  onPickArticle(articleId: string): void;
  onClose(): void;
  /** goes to a page beside the panel (an article, a book, the search page) */
  onPage(href: string): void;
  control: MutableRefObject<PanelBoardControl | null>;
}) {
  /** a newer version of the space asked for opens it again */
  const [opened, setOpened] = useState(0);
  const panel = useMemo<BoardPanel>(() => ({
    go(target) {
      const route = panelRoute(target);
      if ("page" in route) onPage(route.page);
      else onPick(route.panel.spaceId, route.panel.elementId);
    },
    ...(focus ? { focus } : {}),
    reload: () => setOpened((n) => n + 1),
    control,
  }), [onPage, onPick, focus, control, opened]);
  const goFromArticle = (target: Parameters<BoardPanel["go"]>[0]) => {
    const route = panelArticleRoute(target);
    if ("page" in route) onPage(route.page);
    else if (route.panel.articleId) onPickArticle(route.panel.articleId);
    else if (route.panel.spaceId) onPick(route.panel.spaceId, route.panel.elementId);
  };
  const shown = spaceId ?? articleId ?? null;
  // the list over what is shown (which stays as it is under it), to pick another board or article
  const [picking, setPicking] = useState(false);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  useEffect(() => setPicking(false), [spaceId, articleId]);
  // the name in the bar: read again as another one is opened (one just made, renamed)
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    setName(null);
    if (!shown) return;
    let alive = true;
    if (spaceId) api.listSpaces().then((list) => { if (alive) setName(list.find((s) => s.id === spaceId)?.name ?? null); }, () => {});
    else api.listArticles().then((list) => { if (alive) setName(list.find((a) => a.id === articleId)?.title ?? null); }, () => {});
    return () => { alive = false; };
  }, [shown]);
  const href = spaceId ? `/s/${encodeURIComponent(spaceId)}` : articleId ? `/read/${encodeURIComponent(articleId)}` : null;
  const pickBoard = (id: string) => { setPicking(false); if (id !== spaceId) onPick(id); };
  const pickArticle = (id: string) => { setPicking(false); if (id !== articleId) onPickArticle(id); };

  return (
    <aside className="space-panel" aria-label={t("panel.panel")}>
      <div className="space-panel-bar">
        {shown ? (
          <>
            {/* the name is where another board or article is picked: the list opens over it */}
            <button type="button" className="space-switch" aria-label={t("panel.switch")} aria-expanded={picking}
              title={t("panel.switch")} onClick={() => setPicking((p) => !p)}>
              {spaceId ? <BoardIcon size={16} /> : <NoteIcon />}
              <span className="space-switch-name">{name ?? (spaceId ? t("panel.board") : t("panel.article"))}</span><Chevron open />
            </button>
            {/* an article's 編輯 stands here, in the panel's head (PanelArticle puts it in) */}
            <span className="space-panel-actions" ref={setActions} />
            <a className="space-panel-icon" href={href!} target="_blank" rel="noopener"
              aria-label={t("panel.openTab")} title={t("panel.openTab")}><ExternalIcon size={16} /></a>
          </>
        ) : <span className="space-panel-heading">{t("panel.pick")}</span>}
        <button type="button" className="space-panel-icon" aria-label={t("panel.close")} title={t("panel.close")} onClick={onClose}><FoldIcon /></button>
      </div>
      <div className="space-panel-body">
        {spaceId ? <PanelBoard key={`${spaceId}:${focus ?? ""}:${opened}`} spaceId={spaceId} panel={panel} />
          : articleId ? <div className="panel-article-scroll"><PanelArticle key={articleId} articleId={articleId} onGo={goFromArticle} actions={actions} control={control} /></div>
          : null}
        {(!shown || picking) && (
          <PanelPicker reading={reading} current={shown} onPickBoard={pickBoard} onPickArticle={pickArticle}
            {...(shown ? { onCancel: () => setPicking(false) } : {})} />
        )}
      </div>
    </aside>
  );
}

/** the board's elements read, then the editor of its kind (as on /s/<id>, pages/SpaceRoute.tsx) */
function PanelBoard({ spaceId, panel }: { spaceId: string; panel: BoardPanel }) {
  const load = useBoardLoad(spaceId);
  // the editors wire their save safeguards on mount, so they must know for sure whether this is the owner
  const { loading: authLoading } = useAuth();
  if (load.state === "loading" || authLoading) return <Loading />;
  if (load.state === "notfound") return <p className="page muted">{t("panel.missing")}</p>;
  if (load.state === "error") return <p className="page error">{t("panel.loadFailed")}{load.message}</p>;
  const { kind } = load.data.space;
  return (
    <Suspense fallback={<Loading />}>
      {kind === "mindmap" ? <MindMap data={load.data} panel={panel} />
        : kind === "loops" ? <LoopDiagram data={load.data} panel={panel} />
        : <FreeBoard data={load.data} panel={panel} />}
    </Suspense>
  );
}

/** the words a name is matched by: NFKC, any case */
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

type Show = "all" | "boards" | "articles";
interface Row { id: string; board: boolean; name: string; kind: string; where?: string; at: number }

/** an article's folders from the top, joined with " / "; "" in 未分類 */
function folderPath(folders: ReadonlyMap<string, FolderRecord>, id: string | undefined): string {
  const names: string[] = [];
  for (let at = id ? folders.get(id) : undefined, n = 0; at && n < 50; at = at.parentId ? folders.get(at.parentId) : undefined, n++) names.unshift(at.name);
  return names.join(" / ");
}

/**
 * The boards and articles to open beside what is read, the last edited first: searched by name (and an article's
 * folders), all of them or only boards or articles. The article read beside the panel is greyed out; the one shown
 * in it is marked. Enter in the search opens the first found.
 */
function PanelPicker({ reading, current, onPickBoard, onPickArticle, onCancel }: {
  reading: string;
  /** the board or article shown in the panel, when one is */
  current: string | null;
  onPickBoard(spaceId: string): void;
  onPickArticle(articleId: string): void;
  /** back to what is shown, with nothing picked */
  onCancel?(): void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { search.current?.focus(); }, []);
  useEffect(() => {
    let alive = true;
    Promise.all([api.listSpaces(), api.listArticles(), api.listFolders().catch(() => [] as FolderRecord[])]).then(([spaces, articles, folders]) => {
      if (!alive) return;
      const byId = new Map(folders.map((f) => [f.id, f]));
      setRows([
        ...spaces.map((s): Row => ({ id: s.id, board: true, name: s.name, kind: s.kind ? spaceKindName(s.kind) : t("panel.board"), at: s.editedAt })),
        ...articles.map((a: ArticleListItem): Row => {
          const where = folderPath(byId, a.folderId);
          return { id: a.id, board: false, name: a.title, kind: t("panel.article"), ...(where ? { where } : {}), at: a.updatedAt };
        }),
      ].sort((a, b) => b.at - a.at));
    }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const found = rows?.filter((r) => (show === "all" || r.board === (show === "boards"))
    && words.every((w) => fold(`${r.name} ${r.where ?? ""}`).includes(w))) ?? null;
  const open = (r: Row) => (r.board ? onPickBoard(r.id) : onPickArticle(r.id));
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e)) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      if (query) setQuery(""); else onCancel?.();
    } else if (e.key === "Enter") {
      const first = found?.find((r) => r.board || r.id !== reading);
      if (first) { e.preventDefault(); open(first); }
    }
  };
  const tabs: [Show, string][] = [["all", t("panel.all")], ["boards", t("panel.boards")], ["articles", t("panel.articles")]];
  return (
    <div className="panel-picker">
      <div className="panel-picker-head">
        <input ref={search} type="search" aria-label={t("panel.search")} placeholder={t("panel.search")}
          value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} />
        <Segmented role="tablist" aria-label={t("panel.pickWhat")}>
          {tabs.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={show === key} onClick={() => setShow(key)}>{label}</button>
          ))}
        </Segmented>
      </div>
      {failed && <p className="error" role="alert">{t("panel.listFailed")}</p>}
      {!rows && !failed && <Loading />}
      {found && found.length === 0 && (
        <p className="empty-note">{query ? t("panel.noMatch", { query }) : show === "articles" ? t("panel.noArticles") : t("panel.empty")}</p>
      )}
      {found && found.length > 0 && (
        <ul className="panel-picker-list">
          {found.map((r) => {
            const here = !r.board && r.id === reading;
            const meta = here ? t("panel.readingHere") : [r.kind, r.where, timeAgo(r.at)].filter(Boolean).join(" · ");
            return (
              <li key={`${r.board ? "b" : "a"}:${r.id}`}>
                <button type="button" className="panel-picker-row" disabled={here} aria-current={r.id === current ? "true" : undefined}
                  aria-label={t("ui.withHint", { label: r.name, hint: here ? t("panel.readingHere") : r.kind })} onClick={() => open(r)}>
                  <span className="panel-picker-icon" aria-hidden="true">{r.board ? <BoardIcon size={16} /> : <NoteIcon />}</span>
                  <span className="panel-picker-text">
                    <span className="panel-picker-name">{r.name}</span>
                    <span className="panel-picker-meta">{meta}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
