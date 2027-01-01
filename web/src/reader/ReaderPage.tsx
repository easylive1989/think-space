import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useSeen } from "../shell/seen";
import { readByScrolling } from "./article-video";
import { openAsk, rightDock, useAskLaunch, useAskPlace, useAskPlaceNone } from "../shell/ask-launch";
import { lazyWithReload } from "../lazy-with-reload";
import { useAgent, type AgentWrote } from "../ai/use-agent";
import type { AgentJob, ArticleProposal } from "@think/shared";
import { decideRest, pickOf, reviewOf, undecided, type Decision, type Decisions } from "../ai/proposal-review";
import { PageHead } from "../ui/PageHead";
import { Link, useLocation, useSearch } from "wouter";
import { hasTranscript, type ArticleListItem, type ArticleRecord, type ElementSummary, type FolderRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { mentionResolver, openMention } from "../cards/mention-resolver";
import { readingOrder } from "../highlights/order";
import { useDocHighlights } from "../highlights/use-doc-highlights";
import { PanelSlot } from "../space-panel/PanelSlot";
import { useSpacePanel } from "../space-panel/use-space-panel";
import { SiteHeader } from "../pages/SiteHeader";
import { articleHref, summaryTarget, followTarget } from "../search/SearchResults";
import { onSideRequest, togglePageSide, useShowsSide, useWideSide } from "../shell/side";
import { useShortcuts } from "../shell/shortcuts";
import { ArticleEditor, type EditorAgentControl } from "./ArticleEditor";
import { dropDraft, readDraft, type ArticleDraft } from "./article-draft";
import { DraftOffer } from "./DraftOffer";
import { ArticleSidePanel, useArticleRelations, type SideTab } from "./ArticleSidePanel";
import { ArticleTop } from "./ArticleTop";
import { readArticleSize } from "./article-look";
import { rememberSideFolded, sideFolded } from "./side-fold";
import { ArticleSummary } from "./ArticleBrief";
import { ArticleView, type ArticleControl } from "./ArticleView";
import { dropArticle, holdArticle, isHeld, offlineOn } from "../offline/shelf";
import { KeptInstead } from "../offline/KeptInstead";
import { HtmlArticleView } from "./HtmlArticleView";
import type { UploadOutcome } from "./upload-files";
import { PdfArticleView } from "./PdfArticleView";
import { RenameDialog } from "./RenameDialog";
import type { Heading } from "./outline";
import { FolderTree, type TreeActions } from "./FolderTree";
import { MoveDialog } from "./MoveDialog";
import { PlaceArticleDialog } from "./PlaceArticleDialog";
import { SourceDialog } from "./SourceDialog";
import { PublicationDialog } from "./PublicationDialog";
import { ancestorIds, buildTree, folderAndBelow, folderContents, folderPath } from "./folder-tree";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { articleSort } from "./article-order";
import { articleToOpen, lastArticle, rememberLastArticle } from "./last-article";
import { deviceStorage } from "../ui/device-storage";
import { useArticleTranscription, type TranscribeStartResult } from "./use-transcription";
import { TranscriptionBar } from "./TranscriptionBar";
import { Loading } from "../ui/Loading";
import { LoadErrorBoundary } from "../LoadErrorBoundary";
import { keptOf, useKept } from "../ui/kept";
import { useMedia } from "../ui/use-media";
import { SideDivider } from "../shell/SideDivider";
import { EdgeDivider } from "../shell/EdgeDivider";
import { READER_SIDE_COLUMN } from "../shell/edge-width";
import { change } from "../shell/transition";
import { t } from "../i18n";
import { useTitle } from "../ui/title";
import { TrashedNotice, trashNoticeOf } from "../ui/TrashedNotice";
import type { TrashedNotice as TrashedNoticeInfo } from "@think/shared";
import { showSiteOnly } from "../trial/site-only";
import { confirmFirst } from "../ui/confirm";


const EXPANDED_KEY = "think.reader.expanded";

/** AI 生成's panel: loaded when it is first opened (no AI in the trial) */
const ProposalReview = lazyWithReload(() => import("../ai/ProposalReview"));
const ArticleHistory = lazyWithReload(() => import("./ArticleHistory"));

/** folders left open, remembered per browser ("" is 未分類); storage may be unavailable, which only forgets them */
function loadExpanded(): Set<string> {
  try {
    const saved = localStorage.getItem(EXPANDED_KEY);
    if (saved) return new Set(JSON.parse(saved));
  } catch { /* forgotten */ }
  return new Set([""]);
}
function saveExpanded(ids: Set<string>) {
  try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...ids])); } catch { /* forgotten */ }
}

type Load = { state: "loading" } | { state: "missing"; trash?: TrashedNoticeInfo } | { state: "error"; offline: boolean } | { state: "ready"; article: ArticleRecord };

/**
 * The reading area: the folder tree on the left, the article in the middle (read, or edited), its links and outline
 * on the right. Only the owner has one; on a phone the two side columns open as drawers.
 */
export function ReaderPage({ params }: { params: { articleId?: string } }) {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  if (!owner) {
    return (
      <>
        <SiteHeader title={t("reader.docs")} />
        <main className="page"><p>{t("reader.docsOwnerOnly")}<Link href="/login" className="button-link sm">{t("ui.login")}</Link></p></main>
      </>
    );
  }
  return <Reader articleId={params.articleId ? decodeURIComponent(params.articleId) : undefined} />;
}

/** how long the article left stays while the next is read, before the page says it is loading */
const HOLD_MS = 2000;

function Reader({ articleId: wanted }: { articleId?: string }) {
  const [, navigate] = useLocation();
  const [folders, setFolders] = useKept<FolderRecord[]>("docs.folders", []);
  const [articles, setArticles] = useKept<ArticleListItem[]>("docs.articles", []);
  const [treeError, setTreeError] = useState(false);
  const [expanded, setExpanded] = useState(loadExpanded);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  // a folder whose delete is being asked about, with what goes with it
  const [deleting, setDeleting] = useState<{ folder: FolderRecord; folders: number; articles: number } | null>(null);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [editing, setEditing] = useState(() => new URLSearchParams(window.location.search).has("edit"));
  // the article read stays on the page, untouchable, until the one asked for (`wanted`, the address) is read: the page
  // is about `articleId` until then. One being edited goes at once, so that it is saved as it goes
  const [shownId, setShownId] = useState(wanted);
  const held = !!wanted && shownId !== wanted && !editing && load.state === "ready" && load.article.id === shownId;
  const articleId = held ? shownId : wanted;
  const [savedAt, setSavedAt] = useState(0);
  const [drawer, setDrawer] = useState<"tree" | "side" | null>(null);
  const moveDrawer = (to: "tree" | "side" | null) => change("drawer", () => setDrawer(to));
  // the tree is the side column: the ribbon's 文件 hides it on a wide screen, opens it as a drawer on a narrower one
  const [treeHidden, setTreeHidden] = useState(false);
  useEffect(() => onSideRequest((wide) => {
    if (wide) change("area", () => setTreeHidden((h) => !h));
    else setDrawer((d) => (d === "tree" ? null : "tree"));
  }), []);
  // a window widening past the drawer's screens puts the tree back in its column, without the drawer's backdrop
  const wide = useWideSide();
  useEffect(() => { if (wide) setDrawer((d) => (d === "tree" ? null : d)); }, [wide]);
  useShowsSide(wide ? !treeHidden : drawer === "tree");
  // an article's text size, chosen on 設定 and kept on this device for every article
  const [textSize] = useState(() => readArticleSize(deviceStorage()));
  // the right column folded away on a wide screen (remembered on this device); narrower, it is a drawer
  const [sideFold, setSideFold] = useState(() => sideFolded(deviceStorage()));
  const foldSide = (folded: boolean) => { setSideFold(folded); rememberSideFolded(deviceStorage(), folded); };
  const [notice, setNotice] = useState<string | null>(null);
  /** a passing word that something went as asked */
  const [done, setDone] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 6000);
    return () => clearTimeout(timer);
  }, [done]);
  const [moving, setMoving] = useState(false);
  const [placing, setPlacing] = useState(false);
  /** files being uploaded into a folder: which of how many, by name */
  const [uploading, setUploading] = useState<{ name: string; index: number; count: number } | null>(null);
  const [renaming, setRenaming] = useState<{ problem: string | null; busy: boolean } | null>(null);
  const [sourcing, setSourcing] = useState<{ problem: string | null; busy: boolean } | null>(null);
  const [publishing, setPublishing] = useState<{ busy: boolean } | null>(null);
  const [sideTab, setSideTab] = useState<SideTab>("backlinks");
  // AI is 問 AI's dialog since docs/superpowers/specs/2026-12-16-one-ai-entry-design.md: the page lends it this article
  const askOpen = useAskLaunch().open;
  // a space beside the article: the tree goes while it is open (the ribbon's 文件 still brings it), and comes back after
  const panel = useSpacePanel();
  const foldTree = panel.open;
  const treeBeforePanel = useRef<boolean | null>(null);
  const treeHiddenNow = useRef(treeHidden);
  treeHiddenNow.current = treeHidden;
  useEffect(() => {
    if (foldTree) {
      if (treeBeforePanel.current === null) {
        treeBeforePanel.current = treeHiddenNow.current;
        setTreeHidden(true);
      }
    } else if (treeBeforePanel.current !== null) {
      setTreeHidden(treeBeforePanel.current);
      treeBeforePanel.current = null;
    }
  }, [foldTree]);


  /** set once the tree's list has come; until then the count is not the tree's to tell */
  const treeFresh = useRef(false);
  /** the article /read opened by itself */
  const openedItself = useRef<string | null>(null);
  const treeRead = useRef(keptOf("docs.articles") !== undefined);
  const fetchTree = useCallback(() =>
    Promise.all([api.listFolders(), api.listArticles()]).then(([f, a]) => {
      setFolders(f);
      treeRead.current = true;
      treeFresh.current = true;
      setArticles(a);
      setTreeError(false);
    }, () => setTreeError(true)), []);
  const reloadTree = useCallback(() => { void fetchTree(); }, [fetchTree]);
  useEffect(reloadTree, [reloadTree]);
  // a page clipped in another tab shows up when this one is looked at again (重新整理 in the tree does it at once)
  useEffect(() => {
    const onShow = () => { if (document.visibilityState !== "hidden") reloadTree(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [reloadTree]);

  // answers about an article that is no longer the open one (a slow load, the save of the one just left) are dropped
  const openId = useRef(articleId);
  openId.current = articleId;
  const wantedNow = useRef(wanted);
  wantedNow.current = wanted;
  const editingNow = useRef(editing);
  editingNow.current = editing;
  /** `stay`: what is read stays until the answer (another article opened from it); not when it is read again */
  const loadArticle = useCallback((stay = false) => {
    // (/read: an article left through it, or just deleted, is not held for the next, nor shown again as it was)
    if (!wanted) { setShownId(undefined); setLoad({ state: "loading" }); return; }
    setLoad((l) => (stay && l.state === "ready" && !editingNow.current ? l : { state: "loading" }));
    const show = (next: Load) => {
      setShownId(wanted);
      // back on the one held, and editing it already: its answer does not go under what is typed
      setLoad((l) => (stay && editingNow.current && l.state === "ready" && l.article.id === wanted ? l : next));
      // together with the article, not after it was drawn once to be read (?edit)
      if (openId.current !== wanted) setEditing(new URLSearchParams(window.location.search).has("edit"));
    };
    const slow = window.setTimeout(() => {
      if (wantedNow.current === wanted) setLoad((l) => (l.state === "ready" && l.article.id !== wanted ? { state: "loading" } : l));
    }, HOLD_MS);
    api.getArticle(wanted).finally(() => window.clearTimeout(slow)).then(
      (article) => { if (wantedNow.current === wanted) show({ state: "ready", article }); },
      (err) => {
        if (wantedNow.current !== wanted) return;
        // still in the inbox: read there until it is put in 文件
        if (err instanceof ApiError && err.status === 404 && (err.body as { inbox?: boolean } | undefined)?.inbox) {
          navigate(`/inbox/read/${encodeURIComponent(wanted)}`, { replace: true });
          return;
        }
        show(err instanceof ApiError && err.status === 404 ? { state: "missing", trash: trashNoticeOf(err) } : { state: "error", offline: err instanceof ApiError && err.code === "network" });
      },
    );
  }, [wanted]);
  useEffect(() => {
    loadArticle(true);
    setDrawer(null);
    setMoving(false);
    setPlacing(false);
  }, [loadArticle]);
  useEffect(() => {
    setSideTab("backlinks");
    setEditing(new URLSearchParams(window.location.search).has("edit"));
  }, [articleId]);

  // none on /read, though the one left is still loaded; nor while another opens (until it starts loading, the one
  // left is still "ready": shown with the address of the next, it would be asked to go to the next one's ?at=)
  const article = articleId && load.state === "ready" && load.article.id === articleId ? load.article : undefined;
  useSeen("article", article?.id, !article || readByScrolling(article));
  // /read opens the article last read on this device, or the tree's first, rather than an empty page (Paul, 2026-11-19)
  useEffect(() => { if (article) rememberLastArticle(deviceStorage(), article.id); }, [article?.id]);
  useEffect(() => {
    if (articleId || !treeRead.current) return;
    const sort = articleSort(deviceStorage());
    const id = articleToOpen(lastArticle(deviceStorage()), articles, buildTree(folders, articles, sort.by, sort.reversed));
    if (id) { openedItself.current = id; navigate(articleHref(id), { replace: true }); }
  }, [articleId, articles, folders, navigate]);
  // it went by the tree kept from before, and the article is gone since: another, by the tree as it is now
  useEffect(() => {
    if (load.state !== "missing" || !articleId || openedItself.current !== articleId || !treeFresh.current) return;
    if (!articles.some((a) => a.id === articleId)) { openedItself.current = null; navigate("/read", { replace: true }); }
  }, [load, articleId, articles, navigate]);
  /** on /read until the tree comes and an article opens: empty only when there is none (or the tree failed) */
  const opening = !articleId && !treeError && !(treeRead.current && articles.length === 0);
  // what was typed here and never sent to the server (no 完成): offered above the article; 編輯 goes on with it
  const [draft, setDraft] = useState<ArticleDraft | null>(null);
  useEffect(() => {
    setDraft(article && !editing ? readDraft(deviceStorage(), article.id) : null);
  }, [article?.id, editing]);
  const rel = useArticleRelations(article?.id, savedAt);
  // its highlights: cards of them leaving spaces change what mentions it
  const highlights = useDocHighlights(article?.id, () => setSavedAt(Date.now()));
  const listed = useMemo(() => (Array.isArray(highlights.items) ? readingOrder(highlights.items) : highlights.items), [highlights.items]);
  const [lost, setLost] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setLost(new Set()), [article?.id]);

  // read again once its transcript is made (文件 has no translation, 2026-11-24: only the inbox translates)
  const reloadQuietly = useCallback(() => {
    if (!articleId) return;
    api.getArticle(articleId).then((a) => { if (openId.current === articleId) setLoad({ state: "ready", article: a }); }, () => {});
  }, [articleId]);
  // an HTML article (one a script posted) is only read: not edited nor highlighted
  const html = article?.format === "html";
  // a PDF uploaded to 文件: read (and highlighted) in pdf.js, never edited; its outline is the PDF's own
  const pdf = article?.format === "pdf";
  const fixed = html || pdf;
  const [pdfOutline, setPdfOutline] = useState<Heading[]>([]);
  useEffect(() => setPdfOutline([]), [article?.id]);

  // a podcast episode's transcript, made from its audio when asked
  const transcription = useArticleTranscription(article?.audioUrl && !__TRIAL__ ? article.id : undefined, reloadQuietly);
  const [transcribeProblem, setTranscribeProblem] = useState<Exclude<TranscribeStartResult, "started"> | null>(null);
  useEffect(() => setTranscribeProblem(null), [article?.id]);
  const transcribing = transcription.progress?.state === "running" || transcription.progress?.state === "queued";
  const canTranscribe = !!article?.audioUrl && !hasTranscript(article.body) && !transcribing;
  const transcribe = async () => {
    if (__TRIAL__) return showSiteOnly("transcribe");
    setTranscribeProblem(null);
    const result = await transcription.start();
    if (result !== "started") setTranscribeProblem(result);
  };
  const articleControl = useRef<ArticleControl | null>(null);
  // a highlight to go to (?at=, from a highlight card's mention); the address loses it once it was gone to
  const asked = useSearch();
  // (the address is the next article's already while this one is held: this one's is what it was)
  const ownSearch = useRef(asked);
  if (!held) ownSearch.current = asked;
  const search = new URLSearchParams(ownSearch.current);
  const at = search.get("at");
  // 文章的版本歷史 (?history): the article's past versions instead of the article; back goes to it
  const historyOpen = search.has("history");
  const atShown = () => { if (window.location.search) history.replaceState(history.state, "", window.location.pathname); };
  // its folder's path; not known while the folders are not (still loading, or failed)
  const articlePath = article?.folderId && !folders.some((f) => f.id === article.folderId) ? null : folderPath(article?.folderId, folders);
  useTitle(article ? `${article.title} · Think Space` : t("reader.docsPageTitle"));

  // the folders holding the open article are opened, so it can be seen in the tree
  useEffect(() => {
    if (!article) return;
    const path = article.folderId ? [...ancestorIds(article.folderId, folders), article.folderId] : [""];
    if (path.every((id) => expanded.has(id))) return;
    const next = new Set([...expanded, ...path]);
    setExpanded(next);
    saveExpanded(next);
  }, [article?.id, article?.folderId, folders]);

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (!next.delete(id)) next.add(id);
    setExpanded(next);
    saveExpanded(next);
  };

  const fail = (err: unknown, what: string) => {
    const code = err instanceof ApiError ? err.code : "";
    setNotice(code === "folder_not_empty" ? t("reader.folderNotEmpty")
      : code === "folder_cycle" ? t("reader.folderCycle")
      : t("reader.actionFailed", { what }));
  };

  const deleteFolderNow = async (folder: FolderRecord, withContents: boolean) => {
    try {
      await api.deleteFolder(folder.id, withContents);
      const inside = folderAndBelow(folder.id, folders);
      const openWent = articles.some((a) => a.id === wanted && a.folderId && inside.has(a.folderId));
      // gone from the list at once, so /read does not open one of them again before the tree comes back
      setArticles((as) => as.filter((a) => !a.folderId || !inside.has(a.folderId)));
      reloadTree();
      if (openWent) navigate("/read");
    } catch (err) { fail(err, t("ui.delete")); }
  };

  const actions: TreeActions = {
    openArticle: (id) => navigate(articleHref(id)),
    async newNote(folderId) {
      try {
        const created = await api.createArticle({ title: t("reader.untitled"), body: "", ...(folderId ? { folderId } : {}) });
        reloadTree();
        navigate(`${articleHref(created.id)}?edit`);
      } catch (err) { fail(err, t("reader.addNote")); }
    },
    async newFolder(parentId) {
      try {
        const created = await api.createFolder(t("reader.newFolder"), parentId ?? undefined);
        if (parentId) {
          const next = new Set([...expanded, parentId]);
          setExpanded(next);
          saveExpanded(next);
        }
        setFolders((fs) => [...fs, created]);
        setRenamingId(created.id);
      } catch (err) { fail(err, t("reader.addFolder")); }
    },
    async renameFolder(id, name) {
      try { await api.updateFolder(id, { name }); reloadTree(); } catch (err) { fail(err, t("reader.rename")); }
    },
    async styleFolder(id, pick) {
      // shown at once; the tree is fetched again either way
      const [key, value] = "color" in pick ? ["color", pick.color] as const : ["icon", pick.icon] as const;
      setFolders((fs) => fs.map((f) => {
        if (f.id !== id) return f;
        const { [key]: _, ...rest } = f;
        return value ? { ...rest, [key]: value } : rest;
      }));
      try { await api.updateFolder(id, pick); } catch (err) { fail(err, t("reader.changeLook")); }
      reloadTree();
    },
    deleteFolder(folder) {
      setDeleting({ folder, ...folderContents(folder.id, folders, articles) });
    },
    async deleteArticle(a) {
      if (!(await confirmFirst(t("reader.deleteArticleConfirm", { title: a.title }), t("ui.delete")))) return;
      try {
        await api.deleteArticle(a.id);
        // gone from the list at once, so /read does not open it again before the tree comes back
        setArticles((as) => as.filter((x) => x.id !== a.id));
        reloadTree();
        if (a.id === wanted) navigate("/read");
      } catch (err) { fail(err, t("ui.delete")); }
    },
    async orderFolders(ids) {
      // shown at once; the tree is fetched again either way (another device may have added or moved a folder)
      const at = new Map(ids.map((id, i) => [id, i]));
      setFolders((fs) => fs.map((f) => (at.has(f.id) && !f.parentId ? { ...f, position: at.get(f.id)! } : f)));
      try { await api.orderFolders(ids); } catch (err) {
        setNotice(err instanceof ApiError && err.code === "folder_order_changed" ? t("reader.folderOrderChanged") : t("reader.reorderFailed"));
      }
      reloadTree();
    },
    async upload(files, folderId) {
      if (files.length === 0 || uploading) return;
      setNotice(null);
      setUploading({ name: files[0]!.name, index: 0, count: files.length });
      let outcomes: UploadOutcome[];
      try {
        const { uploadFiles } = await import("./upload-files");
        outcomes = await uploadFiles(files, folderId, (name, index) => setUploading({ name, index, count: files.length }));
      } catch {
        outcomes = files.map((f) => ({ file: f.name, ok: false, reason: t("reader.uploadFailed") }));
      }
      setUploading(null);
      const made = outcomes.filter((o): o is Extract<UploadOutcome, { ok: true }> => o.ok);
      const failed = outcomes.filter((o): o is Extract<UploadOutcome, { ok: false }> => !o.ok);
      if (made.length > 0) {
        // the folder it went into is opened, so the new article can be seen
        const into = made[made.length - 1]!.article.folderId;
        if (into && !expanded.has(into)) {
          const next = new Set([...expanded, into]);
          setExpanded(next);
          saveExpanded(next);
        }
        reloadTree();
        navigate(articleHref(made[made.length - 1]!.article.id));
        const fresh = made.filter((o) => !o.existing).length;
        setDone({
          text: fresh === 0 ? t("reader.uploadExisting", { title: made[made.length - 1]!.article.title }) : made.length < outcomes.length || fresh < made.length
            ? t("reader.uploadedSome", { n: fresh, of: outcomes.length }) : t("reader.uploaded", { n: fresh }),
          at: Date.now(),
        });
      }
      if (failed.length > 0) setNotice(failed.map((o) => t("reader.uploadNotDone", { name: o.file, reason: o.reason })).join("\n"));
    },
    async move(dragged, into) {
      try {
        if (dragged.type === "folder") await api.updateFolder(dragged.id, { parentId: into });
        else {
          const moved = await api.updateArticle(dragged.id, { folderId: into });
          // what is open now, as it is now: another article may have opened, or this one been saved, meanwhile
          if (moved.id === openId.current) {
            setLoad((l) => (l.state === "ready" && l.article.id === moved.id ? { state: "ready", article: { ...l.article, folderId: moved.folderId } } : l));
          }
        }
        reloadTree();
      } catch (err) { fail(err, t("reader.move")); }
    },
  };

  // 留在這台裝置 (docs/adr/0143-keep-on-this-device.md)
  const [heldHere, setHeldHere] = useState(false);
  const openHere = article?.id;
  useEffect(() => {
    setHeldHere(false);
    if (!openHere || !offlineOn()) return;
    let live = true;
    void isHeld(openHere).then((on) => { if (live) setHeldHere(on); });
    return () => { live = false; };
  }, [openHere]);
  const keepOnDevice = async (id: string) => {
    const was = heldHere;
    // (read again when it did not go: another page may have cleared what is kept since this one was opened)
    const went = was ? await dropArticle(id)
      : (await holdArticle(id)) || (await api.getArticle(id).then(() => holdArticle(id), () => false));
    if (openId.current !== id) return;
    if (went) setHeldHere(!was);
    if (went) setDone({ text: was ? t("offline.letGoNow") : t("offline.heldNow"), at: Date.now() });
    else setNotice(was ? t("offline.letGoFailed") : t("offline.holdFailed"));
  };

  const openSummary = (s: ElementSummary | undefined) => {
    if (s?.status === "ok") followTarget(summaryTarget(s), navigate);
  };
  const onHeading = (index: number) => {
    if (pdf) {
      articleControl.current?.heading?.(index);
      setDrawer(null);
      return;
    }
    const headings = document.querySelectorAll(".article-read .article-body :is(h1, h2, h3, h4, h5, h6)");
    headings[index]?.scrollIntoView({ behavior: "smooth", block: "start" });
    setDrawer(null);
  };

  const onSaved = (saved: ArticleRecord) => {
    setArticles((list) => list.map((a) => (a.id === saved.id ? { ...a, title: saved.title, version: saved.version, updatedAt: saved.updatedAt } : a)));
    if (saved.id !== openId.current) return;
    setLoad({ state: "ready", article: saved });
    // a new title is what every mention of it now reads
    mentionResolver.invalidate();
    setSavedAt(saved.updatedAt);
  };
  const copyLink = async (id: string) => {
    const url = new URL(articleHref(id), window.location.origin).href;
    // the clipboard is missing outside https, and may be refused
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setNotice(t("diagram.copyFailed", { url }));
      return;
    }
    setDone({ text: t("reader.copied"), at: Date.now() });
  };
  /** a new title for a PDF or HTML article (its words are its file's): from the version shown */
  const rename = async (article: ArticleRecord, title: string) => {
    setRenaming({ problem: null, busy: true });
    try {
      const saved = await api.updateArticle(article.id, { base: article.version, title });
      setLoad((l) => (l.state === "ready" && l.article.id === saved.id ? { state: "ready", article: saved } : l));
      setRenaming(null);
      reloadTree();
    } catch (err) {
      setRenaming({ problem: err instanceof ApiError && err.code === "conflict" ? t("reader.renameConflict") : t("reader.renameFailed"), busy: false });
    }
  };
  const setSource = async (id: string, sourceUrl: string | null) => {
    setSourcing({ problem: null, busy: true });
    try {
      const changed = await api.updateArticle(id, { sourceUrl });
      const apply = <T extends { sourceUrl?: string }>(a: T): T => {
        const { sourceUrl: _, ...rest } = a;
        return { ...rest, ...(changed.sourceUrl ? { sourceUrl: changed.sourceUrl } : {}) } as T;
      };
      setArticles((list) => list.map((a) => (a.id === id ? apply(a) : a)));
      setLoad((l) => (l.state === "ready" && l.article.id === id ? { state: "ready", article: apply(l.article) } : l));
      setSourcing(null);
      setDone({ text: changed.sourceUrl ? t("reader.sourceSaved") : t("reader.sourceRemoved"), at: Date.now() });
    } catch (err) {
      const known = err instanceof ApiError && err.code === "already_saved" ? (err.body as { article?: { title?: string } }).article : undefined;
      if (known) { setSourcing({ problem: t("reader.urlTaken", { title: known.title ?? "" }), busy: false }); return; }
      setSourcing(null);
      fail(err, t("reader.saveSource"));
    }
  };
  /** its date and summary on the blog (null: none). Not an edit: its version stays */
  const setPublication = async (id: string, set: { publishedOn: string | null; summary: string | null }) => {
    setPublishing({ busy: true });
    try {
      const changed = await api.updateArticle(id, set);
      const apply = <T extends { publishedOn?: string; summary?: string }>(a: T): T => {
        const { publishedOn: _d, summary: _s, ...rest } = a;
        return { ...rest, ...(changed.publishedOn ? { publishedOn: changed.publishedOn } : {}), ...(changed.summary ? { summary: changed.summary } : {}) } as T;
      };
      setArticles((list) => list.map((a) => (a.id === id ? apply(a) : a)));
      setLoad((l) => (l.state === "ready" && l.article.id === id ? { state: "ready", article: apply(l.article) } : l));
      setPublishing(null);
      setDone({ text: t("reader.publicationSaved"), at: Date.now() });
    } catch (err) {
      setPublishing(null);
      fail(err, t("reader.savePublication"));
    }
  };
  const showHighlight = (id: string) => {
    if (articleControl.current?.show(id)) setDrawer(null);
  };
  const showBacklinks = () => {
    setSideTab("backlinks");
    if (sideInColumn()) foldSide(false);
    else setDrawer("side");
  };
  /** the side column is beside the article on a wide screen without a space beside it; otherwise it is a drawer */
  const sideInColumn = () => !panel.open && !window.matchMedia?.("(max-width: 1100px)").matches;
  // a drawer takes the keyboard while it is open: focus goes into it, Esc closes it and gives focus back
  useEffect(() => {
    if (!drawer) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = document.querySelector<HTMLElement>(drawer === "tree" ? ".reader.drawer-tree .reader-tree" : ".reader.drawer-side .reader-side-wrap");
    box?.querySelector<HTMLElement>('[tabindex="0"], a[href], button:not(:disabled), input, [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog:modal, .menu-list")) return;
      moveDrawer(null);
      opener?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);
  const toggleTree = () => moveDrawer(drawer === "tree" ? null : "tree");
  /** the tree beside the article on a wide screen (until hidden); narrower, it is a drawer */
  const treeBeside = wide && !treeHidden;
  const showTree = () => (wide ? change("area", () => setTreeHidden(false)) : toggleTree());
  const hideTree = () => (wide ? change("area", () => setTreeHidden(true)) : moveDrawer(null));
  // the side column beside the article: on a wide screen, without a space beside it, until folded
  const sideScreen = useMedia("(min-width: 1101px)");
  const sideShown = drawer === "side" || (sideScreen && !panel.open && !sideFold);
  const toggleSide = () => {
    if (sideInColumn()) change("area", () => foldSide(!sideFold));
    else moveDrawer(drawer === "side" ? null : "side");
  };
  const closeSide = () => {
    if (sideInColumn()) foldSide(true);
    else setDrawer(null);
  };
  // AI 生成 (docs/superpowers/specs/2026-11-25-ai-agent-design.md 4.2): the agent writes the article on the server;
  // each write is put on the page as it lands (in the editor too), and the blocks it changed are marked
  const editorControl = useRef<EditorAgentControl | null>(null);
  const [replaced, setReplaced] = useState<ArticleRecord | undefined>(undefined);
  const [aiChanged, setAiChanged] = useState<{ blocks: string[]; job: AgentJob; at: number } | null>(null);
  const onAgentWrote = ({ job }: AgentWrote) => {
    const id = job.changes[0]?.targetId ?? openId.current;
    if (!id || id !== openId.current) return;
    const before = load.state === "ready" && load.article.id === id ? load.article.body : "";
    // waited for: the editor stays locked until it has what was written
    return api.getArticle(id).then(async (a) => {
      if (openId.current !== id) return;
      setLoad({ state: "ready", article: a });
      setArticles((list) => list.map((x) => (x.id === a.id ? { ...x, title: a.title, version: a.version, updatedAt: a.updatedAt } : x)));
      setReplaced(a);
      mentionResolver.invalidate();
      const { changedBlocks } = await import("../ai/changed-blocks");
      setAiChanged({ blocks: job.undone ? [] : changedBlocks(before, a.body), job, at: Date.now() });
    }, () => {});
  };
  const agent = useAgent("article", article?.id ?? "", { open: askOpen, off: !article || fixed || __TRIAL__, onWrote: onAgentWrote, first: null });
  /** what AI proposed and the owner has not decided on (said over the article while the panel is closed) */
  const proposalWaiting = agent.running ? undefined : agent.waiting;
  // what it proposes is drawn in the article itself (Task 2 of docs/superpowers/specs/2026-12-02-ai-proposals-design.md):
  // opened when a message of this page ends with a proposal, or from 看差異; each place is said yes or no to, and the
  // article is written once, when the last one is
  const [reviewing, setReviewing] = useState(false);
  const [proposal, setProposal] = useState<ArticleProposal | null>(null);
  const [decisions, setDecisions] = useState<Decisions>({});
  /** what was decided is being written (or let go): nothing is decided meanwhile */
  const [settling, setSettling] = useState(false);
  const ranHere = useRef(false);
  if (agent.running) ranHere.current = true;
  const waitingId = proposalWaiting?.proposal.id;
  useEffect(() => {
    if (!agent.waiting || agent.running) return;
    // (while the article is edited: what was typed is saved and the editor left, so the difference shows; a save that
    // fails keeps the editor and says why, and 看差異 stays)
    if (ranHere.current) void openReview();
    ranHere.current = false;
  }, [agent.waiting, agent.running]);
  // read whenever it may be another one (a message added to it): what was decided on the old one goes
  const shown = useRef<ArticleProposal | null>(null);
  const showProposal = (p: ArticleProposal | null) => {
    if (p && shown.current?.id === p.id && shown.current.updatedAt === p.updatedAt) return;
    shown.current = p;
    setProposal(p);
    setDecisions({});
  };
  useEffect(() => {
    if (!waitingId) return showProposal(null);
    if (!reviewing) return;
    let gone = false;
    void agent.proposed(waitingId).then((p) => { if (!gone) showProposal(p); }, () => { if (!gone) setReviewing(false); });
    return () => { gone = true; };
  }, [waitingId, agent.waiting, reviewing]);
  useEffect(() => { setReviewing(false); ranHere.current = false; }, [articleId]);
  const openReview = async () => {
    if (editing) {
      const problem = editorControl.current ? await editorControl.current.flush() : null;
      if (problem) return setNotice(problem);
      leaveEditing();
    }
    setReviewing(true);
  };
  /** writes the places that were taken (none of them: lets the proposal go) */
  const settle = async (p: ArticleProposal, said: Decisions) => {
    const { places } = reviewOf(p.before, p.after);
    const { taken, ...only } = pickOf(places, said);
    // a draft kept on this device was written on the version the proposal would replace: saved or dropped first
    if (taken && draft) return setNotice(t("reader.draftBeforeAi"));
    setSettling(true);
    try {
      if (!taken) await agent.reject(p.id);
      else await agent.apply(p.id, undefined, { only: { title: only.title, hunks: [...only.hunks] }, seen: p.updatedAt });
      setReviewing(false);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      if (code === "proposal_changed") {
        setNotice(t("reader.proposalChanged"));
        setDecisions({});
        void agent.proposed(p.id).then(showProposal, () => setReviewing(false));
      } else {
        // the article outran it, or it was decided elsewhere: the conversation says which
        setReviewing(false);
        setNotice(code === "changed_since" ? t("reader.proposalNotApplied") : code === "proposal_closed" ? null : t("ai.failed"));
      }
    } finally {
      setSettling(false);
    }
  };
  const decide = (said: Decisions) => {
    setDecisions(said);
    if (proposal && !undecided(reviewOf(proposal.before, proposal.after).places, said).length) void settle(proposal, said);
  };
  // one whose only difference is blank lines or spaces has no place to show: it is applied or let go as a whole
  const review = reviewing && proposalWaiting && proposal && article && !editing && reviewOf(proposal.before, proposal.after).places.length ? proposal : null;
  const showChanged = useCallback(async (scroll: boolean) => {
    if (!aiChanged?.blocks.length) return;
    const root = document.querySelector(".article-read .article-body, .article-body-editing .ProseMirror");
    if (!root) return;
    const { markChanged } = await import("../ai/changed-blocks");
    const first = markChanged(root, aiChanged.blocks);
    if (scroll) first?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [aiChanged]);
  // marked once the new text is drawn (again when the difference shown in its place makes way for it: on a slow device
  // the write is heard of first, with no text there to mark)
  useEffect(() => {
    if (!aiChanged) return;
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => void showChanged(false)));
    // the text drawn again (the article read once more after the write): marked again (reading only: the editor's
    // paragraphs change as the owner types)
    const root = document.querySelector(".article-read .article-body");
    const redrawn = root ? new MutationObserver(() => void showChanged(false)) : null;
    if (root) redrawn!.observe(root, { childList: true });
    return () => { cancelAnimationFrame(frame); redrawn?.disconnect(); };
  }, [aiChanged, showChanged, !!review]);
  useEffect(() => { setAiChanged(null); setReplaced(undefined); }, [articleId]);
  // (an article AI cannot change, or none: 問 AI need not wait for it)
  useAskPlaceNone(articleId && (load.state === "missing" || load.state === "error" || (article && (fixed || __TRIAL__))) ? articleId : null);
  useAskPlace(article && !held && !fixed && !__TRIAL__ ? {
    scope: "article", id: article.id, agent,
    context: () => editorControl.current?.context() ?? {},
    beforeSend: async () => {
      if (editing) return editorControl.current ? editorControl.current.flush() : null;
      if (draft) return t("reader.draftBeforeAi");
      return null;
    },
    review: () => void openReview(),
    show: (job) => { if (aiChanged?.job.id === job.id) void showChanged(true); },
  } : null);

  // 全站快捷鍵: e edits, [ the tree (as the ribbon's 文件 does), ] 被提到、畫線與大綱, p the panel beside, n a new note
  // (in the folder of the article open)
  useShortcuts("help.docs", [
    { key: "e", label: "help.docsEdit", when: !!article && !held && !fixed && !editing && !review, run: () => setEditing(true) },
    { key: "[", label: "help.docsTree", run: () => { if (!togglePageSide()) toggleTree(); } },
    { key: "]", label: "help.docsSide", when: !!article, run: toggleSide },
    { key: "p", label: "help.docsPanel", when: !!article && !editing && panel.available, run: panel.toggle },
    { key: "n", label: "help.docsNew", when: !editing, run: () => void actions.newNote(article?.folderId ?? null) },
  ]);

  /** the article's bar: when it is edited, `done` (how far it is saved, and 完成) stands where 編輯 is */
  const articleTop = (done?: ReactNode) => article && (
    <ArticleTop path={articlePath} done={done} readOnly={fixed} {...(pdf ? { title: article.title } : {})}
      onEdit={() => setEditing(true)}
      {...(treeBeside ? {} : { onTree: showTree, treeOpen: drawer === "tree" })} onSide={toggleSide} sideOpen={sideShown}
      {...(fixed ? { onRename: () => setRenaming({ problem: null, busy: false }) } : {})}
      {...(!fixed ? { onHistory: __TRIAL__ ? () => showSiteOnly("history") : () => navigate(`${articleHref(article.id)}?history`) } : {})}
      onMove={() => setMoving(true)} onPlace={() => setPlacing(true)} onSource={() => setSourcing({ problem: null, busy: false })} onPublication={() => setPublishing({ busy: false })} onCopyLink={() => void copyLink(article.id)} onDelete={() => void actions.deleteArticle(article)}
      {...(!pdf && !done && offlineOn() ? { onDevice: { held: heldHere, run: () => void keepOnDevice(article.id) } } : {})}
      {...(panel.available ? { onSpacePanel: panel.toggle, spacePanelOpen: panel.open } : {})}
      {...(canTranscribe ? { onTranscribe: () => void transcribe() } : {})}
      />
  );

  const leaveEditing = () => {
    setEditing(false);
    if (window.location.search) history.replaceState(history.state, "", window.location.pathname);
  };

  return (
    <div className="reader-page">
      <SiteHeader title={t("reader.docs")} />
      {/* an article being read has these in its own bar (ArticleTop); one loading will, so none flashes up meanwhile */}
      {!opening && !(articleId && (load.state === "loading" || load.state === "ready")) && (
        <div className="reader-mobile-bar">
          <button type="button" onClick={toggleTree} aria-expanded={drawer === "tree"}>{t("reader.toc")}</button>
          {article && <button type="button" onClick={toggleSide} aria-expanded={drawer === "side"}>{t("reader.sideToggle")}</button>}
        </div>
      )}
      {deleting && (
        <ConfirmDialog
          title={t("reader.deleteFolderConfirm", { name: deleting.folder.name })}
          {...(deleting.articles > 0
            ? { body: deleting.folders > 0 ? t("reader.deleteFolderBodyDeep", { n: deleting.articles, folders: deleting.folders }) : t("reader.deleteFolderBody", { n: deleting.articles }) }
            : deleting.folders > 0 ? { body: t("reader.deleteFolderSubs", { folders: deleting.folders }) } : {})}
          confirm={deleting.articles > 0 ? t("reader.deleteFolderWith", { n: deleting.articles }) : t("ui.delete")}
          onConfirm={() => { const d = deleting; setDeleting(null); void deleteFolderNow(d.folder, d.folders + d.articles > 0); }}
          onClose={() => setDeleting(null)} />
      )}
      {notice && (
        <div className="reader-notice" role="alert">
          {notice} <button type="button" className="link" onClick={() => setNotice(null)}>{t("ui.close")}</button>
        </div>
      )}
      {done && <div className="reader-notice ok" role="status">{done.text}</div>}
      {uploading && (
        <div className="reader-notice info" role="status">
          {uploading.count > 1
            ? t("reader.uploadingN", { index: uploading.index + 1, count: uploading.count, name: uploading.name })
            : t("reader.uploadingFile", { name: uploading.name })}
        </div>
      )}
      {highlights.notice && (
        <div className="reader-notice" role="alert">
          {highlights.notice} <button type="button" className="link" onClick={highlights.dismiss}>{t("ui.close")}</button>
        </div>
      )}
      {placing && article && <PlaceArticleDialog articleId={article.id} title={article.title} onClose={() => setPlacing(false)} />}
      {moving && article && (
        <MoveDialog moving={{ type: "article", id: article.id }} title={article.title} folders={folders} folderId={article.folderId} onClose={() => setMoving(false)}
          onMove={(into) => { setMoving(false); void actions.move({ type: "article", id: article.id }, into); }} />
      )}
      {renaming && article && (
        <RenameDialog title={article.title} problem={renaming.problem} busy={renaming.busy}
          onClose={() => setRenaming(null)} onSave={(title) => void rename(article, title)} />
      )}
      {sourcing && article && (
        <SourceDialog title={article.title} sourceUrl={article.sourceUrl} problem={sourcing.problem} busy={sourcing.busy}
          onClose={() => setSourcing(null)} onSave={(url) => void setSource(article.id, url)} />
      )}
      {publishing && article && (
        <PublicationDialog title={article.title} publishedOn={article.publishedOn} summary={article.summary} busy={publishing.busy}
          onClose={() => setPublishing(null)} onSave={(set) => void setPublication(article.id, set)} />
      )}
      {drawer && <div className="reader-backdrop" aria-hidden="true" onClick={() => moveDrawer(null)} />}
      <div className={`reader${drawer ? ` drawer-${drawer}` : ""}${treeHidden ? " side-hidden" : ""}${panel.open ? " with-panel" : ""}${sideFold ? " side-folded" : ""}${article ? "" : " no-side"}`}>
        <div className="reader-tree">
          {treeError ? <p className="error">{t("reader.tocFailed")}</p> : (
            <FolderTree folders={folders} articles={articles} activeId={wanted} expanded={expanded} onToggle={toggle}
              renamingId={renamingId} onRenamed={() => setRenamingId(null)} actions={actions} onReload={fetchTree} onHide={hideTree} />
          )}
        </div>
        <SideDivider label={t("reader.resizeToc")} />
        <div className="reader-paper">
          <main key={articleId ?? ""} className="reader-main" inert={held} aria-busy={held || undefined} style={{ "--article-scale": String(textSize / 100) } as CSSProperties}>
            {opening && <Loading />}
            {!articleId && !opening && (
              <div className="reader-empty">
                <PageHead title={t("reader.docs")} />
                <p className="muted">{t("reader.introBefore")}{" "}<code>[[</code>{" "}{t("reader.introAfter")}</p>
                <div className="reader-empty-actions">
                  <button type="button" className="primary" onClick={() => void actions.newNote(null)}>{t("reader.addNote")}</button>
                </div>
              </div>
            )}
            {articleId && load.state === "loading" && <Loading />}
            {articleId && load.state === "missing" && (load.trash
              ? <TrashedNotice id={articleId} notice={load.trash} onRestored={() => { reloadTree(); loadArticle(); }} />
              : <p className="muted">{t("reader.articleMissing")}</p>)}
            {articleId && load.state === "error" && <KeptInstead key={articleId} id={articleId} offline={load.offline} onBack={() => loadArticle()}><p className="error">{t("reader.loadFailed")}</p></KeptInstead>}
            {article && historyOpen && !editing && !fixed && !__TRIAL__ ? (
              <LoadErrorBoundary><Suspense fallback={<Loading />}>
                <ArticleHistory article={article} hasDraft={!!draft}
                  onClose={() => navigate(articleHref(article.id))}
                  onRestored={(saved, label) => {
                    setLoad({ state: "ready", article: { ...article, ...saved } });
                    navigate(articleHref(article.id), { replace: true });
                    setNotice(t("history.restored", { time: label }));
                  }} />
              </Suspense></LoadErrorBoundary>
            ) : article && (editing && !fixed ? (
              <ArticleEditor key={article.id} article={article} onSaved={onSaved} onDone={leaveEditing} top={articleTop}
                locked={agent.running || agent.applying} replaced={replaced} control={editorControl}
                onMention={(id) => openMention(id, openSummary)}
                onReload={async () => {
                  if (!(await confirmFirst(t("reader.reloadConfirm"), t("ui.reload")))) return;
                  dropDraft(deviceStorage(), article.id); leaveEditing(); loadArticle();
                }} />
            ) : (
              <>
                {articleTop()}
                {aiChanged && aiChanged.job.changes.length > 0 && (
                  <div className="agent-changed-bar" role="status">
                    <span>{aiChanged.job.undone ? t("diagram.undone") : aiChanged.blocks.length ? t("reader.aiChangedN", { n: aiChanged.blocks.length }) : t("reader.aiChanged")}</span>
                    {aiChanged.blocks.length > 0 && <button type="button" className="sm link" onClick={() => void showChanged(true)}>{t("reader.seeFirst")}</button>}
                    {!aiChanged.job.undone && (
                      <button type="button" className="sm" onClick={() => void agent.undo(aiChanged.job.id).catch(() => setNotice(t("reader.aiUndoStale")))}>{t("reader.undo")}</button>
                    )}
                    <button type="button" className="sm ghost" aria-label={t("ui.close")} onClick={() => setAiChanged(null)}>×</button>
                  </div>
                )}
                {!askOpen && proposalWaiting && !review && (
                  <div className="agent-changed-bar" role="status">
                    <span>{t("reader.aiProposedN", { who: proposalWaiting.source ?? t("proposals.ai"), n: proposalWaiting.proposal.places })}</span>
                    <button type="button" className="sm" onClick={() => void openReview()}>{t("ai.seeDiff")}</button>
                    <button type="button" className="sm" onClick={() => {
                      openAsk(proposalWaiting.threadId, null, { scope: "article", scopeId: article.id });
                    }}>{t("reader.seeThread")}</button>
                  </div>
                )}
                {draft && (
                  <DraftOffer draft={draft} newerOnServer={article.version !== draft.base} onEdit={() => setEditing(true)}
                    onDrop={() => { dropDraft(deviceStorage(), article.id); setDraft(null); }} />
                )}
                {article.audioUrl && (
                  <TranscriptionBar progress={transcription.progress} problem={transcribeProblem}
                    onTranscribe={() => void transcribe()} onCancel={() => void transcription.cancel()} onDismiss={() => setTranscribeProblem(null)} />
                )}
                {review ? (
                  <LoadErrorBoundary><Suspense fallback={<Loading />}>
                    <ProposalReview proposal={review} decisions={decisions} who={agent.waiting?.source} busy={settling || agent.applying || agent.running} stale={!settling && !agent.applying && review.base !== article.version}
                      onDecide={(key, decision) => {
                        const { [key]: _was, ...rest } = decisions;
                        decide(decision ? { ...rest, [key]: decision } : rest);
                      }}
                      onRest={(decision: Decision) => decide(decideRest(reviewOf(review.before, review.after).places, decisions, decision))}
                      onLater={() => setReviewing(false)} />
                  </Suspense></LoadErrorBoundary>
                ) : html ? <><ArticleSummary article={article} /><HtmlArticleView key={article.id} article={article} keepAs="docs" /></> : pdf ? (
                  <PdfArticleView key={article.id} article={article} highlights={highlights} at={at} control={articleControl} onShown={atShown}
                    lead={<ArticleSummary article={article} />} mentionedBy={rel && rel !== "error" ? rel.mentionedBy.length : undefined}
                    onShowBacklinks={showBacklinks} onQuoted={() => setSavedAt(Date.now())} onOutline={setPdfOutline} toPanel={panel} />
                ) : (
                  <ArticleView key={article.id} article={article} keepAs="docs" lead={<ArticleSummary article={article} />} mentionedBy={rel && rel !== "error" ? rel.mentionedBy.length : undefined}
                    highlights={highlights} at={at} control={articleControl} onShown={atShown} onLost={setLost}
                    onMention={(id) => openMention(id, openSummary)} onShowBacklinks={showBacklinks}
                    onQuoted={() => setSavedAt(Date.now())} toPanel={panel} />
                )}
              </>
            ))}
          </main>
        </div>
        {article && (
          <EdgeDivider column={READER_SIDE_COLUMN} label={t("reader.resizeSide")} className="reader-side-divider" beside={() => document.querySelector(".reader-main")} />
        )}
        {article && (
          <div className="reader-side-wrap" ref={rightDock}>
            <ArticleSidePanel rel={rel} body={fixed ? "" : article.body} {...(pdf ? { outline: pdfOutline } : {})} highlights={listed} lost={lost} tab={sideTab} onTab={setSideTab} onClose={closeSide}
              onOpen={openSummary} onHighlight={(item) => showHighlight(item.highlight.id)} onHeading={onHeading} />
          </div>
        )}
        <PanelSlot panel={panel} {...(articleId ? { reading: articleId } : {})} />
      </div>
    </div>
  );
}
