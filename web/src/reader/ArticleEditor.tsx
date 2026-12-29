import { QUOTA_FULL } from "../api/quota";
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { AGENT_MAX_CURSOR, AGENT_MAX_SELECTION, type AgentStart, type ArticleRecord } from "@think/shared";
import { aroundCursor, selectionMarkdown } from "./ai/ai-text";
import { EditorContent, useEditor, type UseEditorOptions } from "@tiptap/react";
import { api, ApiError } from "../api/client";
import { editorExtensions } from "../cards/markdown";
import { mentionSuggest } from "../cards/mention-suggest";
import { HighlightQuotes } from "../cards/highlight-quote-editor";
import { mentionResolver } from "../cards/mention-resolver";
import { NewCardPop } from "./NewCardPop";
import { imagesOf, insertImages } from "./article-images";
import { ArticleToolbar } from "./ArticleToolbar";
import { deviceStorage } from "../ui/device-storage";
import { dropDraft, readDraft, writeDraft } from "./article-draft";
import { bookmarkAddress } from "@think/shared";
import { stayAtEnd } from "./stay-at-end";
import { isPastedLink, pasteLink, putBookmark, setBookmarkPreview } from "./bookmarks";
import { t } from "../i18n";
import { showSiteOnly } from "../trial/site-only";

/** what AI 生成's panel asks of the editor (docs/superpowers/specs/2026-11-25-ai-agent-design.md 3.2) */
export interface EditorAgentControl {
  /** saves what was typed before a message leaves: why it could not be, or null */
  flush(): Promise<string | null>;
  /** what is selected, or where the cursor is */
  context(): Pick<AgentStart, "selection" | "cursor">;
}

/** how soon after typing stops the draft on this device is written */
const DRAFT_MS = 300;
/** browsers refuse a keepalive request with a larger body; a bigger save on the way out is sent as a plain one */
const KEEPALIVE_MAX_BYTES = 60_000;

/** full: the trial's database is at its limit (413 quota_exceeded) */
export type EditorStatus = "saved" | "unsaved" | "saving" | "error" | "conflict" | "full";

const STATUS_TEXT: Record<EditorStatus, string> = __TRIAL__ ? {
  saved: t("reader.savedLocal"), unsaved: t("reader.draftNotDone"), saving: t("reader.saving"), error: t("reader.saveFailedDone"),
  conflict: t("reader.changedElsewhere"), full: t("reader.trialFull"),
} : {
  saved: t("reader.savedServer"), unsaved: t("reader.draftLocal"), saving: t("reader.saving"), error: t("reader.saveFailedDone"),
  conflict: t("reader.changedElsewhere"), full: t("reader.quotaFull"),
};

/** the articles open in an editor, and how a picture is put at each one's end */
const openEditors = new Map<string, (src: string) => void>();

/**
 * Edits an article's title and markdown body (the card editor's TipTap: tables, colours, `[[` mentions). Sends it to
 * the server only on 完成, on Ctrl/⌘ S and when it closes inside the site (another article, another page); typing
 * only keeps a draft on this device (article-draft.ts), and closing the tab asks first. Every save names the version
 * it started from, so a newer copy elsewhere is never overwritten: the editor stops and says so instead.
 */
export function ArticleEditor(props: {
  article: ArticleRecord;
  onSaved(article: ArticleRecord): void;
  /** leaves editing once what was typed is saved */
  onDone(): void;
  /** someone else's newer copy: reload it (what was typed here is dropped) */
  onReload(): void;
  /**
   * the article's bar above it, as when it is read (AI 生成, ⋯, the columns' toggles): given what stands in for 編輯
   * there (how far it is saved, and 完成); without it, those two have a row of their own
   */
  top?(done: ReactNode): ReactNode;
  /** AI 生成 is changing this article: nothing can be typed meanwhile */
  locked?: boolean;
  /** the article as AI 生成 left it: put in the editor in place of what it has (which was saved before it began) */
  replaced?: ArticleRecord;
  control?: MutableRefObject<EditorAgentControl | null>;
  /** a highlight's quote's 打開原文: opens where it is from, as a mention does */
  onMention?(id: string): void;
}) {
  // a draft left on this device is gone on with, instead of the article as the server has it
  const [start] = useState(() => {
    const server = { title: props.article.title, body: props.article.body, base: props.article.version };
    const draft = readDraft(deviceStorage(), props.article.id);
    // a draft that says what the server already has (saved on the way out, or from another tab) is no draft: its
    // older base would only make the next save a conflict
    if (!draft || (draft.title.trim() === server.title && draft.body === server.body)) return server;
    return draft;
  });
  const [title, setTitle] = useState(start.title);
  const [status, setStatus] = useState<EditorStatus>("saved");
  /** false: this device has no room for the draft, so 完成 is the only way to keep what is typed */
  const [draftKept, setDraftKept] = useState(true);
  const [uploading, setUploading] = useState(0);
  const [uploadFailed, setUploadFailed] = useState(0);
  const [uploadFull, setUploadFull] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  /** an address just pasted on an empty line as a link: offered as a bookmark instead (文章的書籤) */
  const [offer, setOffer] = useState<{ line: number; pasted: string; url: string; top: number; left: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** a card being made from [[ (建立卡片「…」): what was typed, and where to mention it once made */
  const [newCard, setNewCard] = useState<{ query: string; put(card: { id: string; label: string }): void } | null>(null);
  /** the uploads still running: each says how many of its files could not go in */
  const uploads = useRef(new Set<Promise<number>>());
  /** a picture uploaded after the editor closed (another article was opened): put at the article's end */
  const late = useRef(Promise.resolve());
  const addLate = useRef((_src: string) => {});
  const addImages = (picked: File[], at?: number) => {
    let files = picked;
    if (!editor || files.length === 0) return;
    // the trial keeps pictures but no videos (2026-12-19): a video picked, pasted or dropped in is not put in, and the
    // dialog says videos are the site's
    if (__TRIAL__ && files.some((f) => f.type.startsWith("video/"))) {
      showSiteOnly("video");
      files = files.filter((f) => !f.type.startsWith("video/"));
      if (files.length === 0) return;
    }
    setUploading((n) => n + files.length);
    setUploadFailed(0);
    setUploadFull(false);
    const upload: Promise<number> = insertImages(editor, files, { image: (f) => api.uploadImage(f), video: (f) => api.uploadVideo(f) }, at, {
      is: () => state.current.final !== undefined, put: (src) => addLate.current(src),
    }).then(
      ({ failed, full }) => { if (failed) setUploadFailed(failed); setUploadFull(full); return failed; },
      () => { setUploadFailed(files.length); return files.length; },
    ).finally(() => { uploads.current.delete(upload); setUploading((n) => Math.max(0, n - files.length)); });
    uploads.current.add(upload);
  };
  // made once: TipTap re-applies options that differ from the last render's to ProseMirror (view.updateState) on
  // every render, and a render while a word is being picked in an input method (注音, 拼音) can end the pick
  // the editor's options are made once; they reach the current onMention through this
  const mentionRef = useRef(props.onMention);
  mentionRef.current = props.onMention;
  const [options] = useState<UseEditorOptions>(() => ({
    extensions: [...editorExtensions(), HighlightQuotes.configure({ resolver: mentionResolver, onOpen: (id) => mentionRef.current?.(id) }), mentionSuggest({
      spaceId: "",
      embedBoards: true,
      // the trial has no cards outside a board
      ...(__TRIAL__ ? {} : { createCard: (query: string, put: (card: { id: string; label: string }) => void) => setNewCard({ query, put }) }),
    })],
    content: start.body,
    contentType: "markdown",
    autofocus: false,
    editorProps: {
      // the caret is kept clear of the sticky editing bar at the top (up to ~135px on a phone) and of a phone's tab bar
      // at the bottom: ProseMirror scrolls the selection into view against the window's edges, not the page's padding
      scrollThreshold: { top: 150, bottom: 80, left: 0, right: 0 },
      scrollMargin: { top: 150, bottom: 80, left: 5, right: 5 },
      // pasted or dropped pictures and videos are uploaded and put in; anything else is left to the editor
      handlePaste: (_view, event) => {
        const files = imagesOf(event.clipboardData?.files);
        if (files.length === 0) return pastedRef.current(event.clipboardData?.getData("text/plain") ?? "");
        addImagesRef.current(files);
        return true;
      },
      handleDrop: (view, event) => {
        const files = imagesOf((event as DragEvent).dataTransfer?.files);
        if (files.length === 0) return false;
        event.preventDefault();
        addImagesRef.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
    },
  }));
  const editor = useEditor(options);
  useEffect(() => {
    if (!editor || start.body === "") return;
    // 編輯 goes on at the article's end: the caret there, and the page scrolled to it (2026-12-29, Paul's ask).
    // The empty line under a code block or a table that ends the article is only put in with a first transaction:
    // without one before it, the caret would land in the code
    editor.view.dispatch(editor.state.tr);
    editor.commands.focus("end");
    return stayAtEnd(editor, editor.view.dom);
  }, [editor]);
  useEffect(() => {
    if (!editor) return;
    const id = props.article.id;
    const put = (src: string) => void editor.chain().insertContentAt(editor.state.doc.content.size, { type: "image", attrs: { src, alt: "" } }).run();
    openEditors.set(id, put);
    return () => { if (openEditors.get(id) === put) openEditors.delete(id); };
  }, [editor, props.article.id]);
  // the editor's handlers are made once; they reach the current addImages (which needs the editor) through this
  const addImagesRef = useRef(addImages);
  addImagesRef.current = addImages;

  /** a bookmark of `url`, its page read on the server (the picture kept there); the address alone if it cannot be */
  const addBookmark = (url: string, replace?: number) => {
    if (!editor) return;
    setOffer(null);
    const key = putBookmark(editor, url, replace !== undefined ? { replace } : {});
    void api.bookmarkPreview(url).then(
      (b) => setBookmarkPreview(editor, key, b),
      () => setBookmarkPreview(editor, key, { url, title: "", description: "" }),
    );
  };
  /** an address alone, pasted on an empty line: a link, with 文字連結／書籤 beside it (the trial has no bookmarks) */
  const pasted = (text: string): boolean => {
    const raw = text.trim();
    const url = bookmarkAddress(raw);
    if (__TRIAL__ || !editor || !url || !/^https?:\/\//i.test(raw)) return false;
    const got = pasteLink(editor, raw);
    if (!got) return false;
    const at = editor.view.coordsAtPos(got.line + 1);
    const outer = box.current?.getBoundingClientRect();
    setOffer({ line: got.line, pasted: raw, url, top: at.bottom - (outer?.top ?? 0) + 6, left: Math.max(0, at.left - (outer?.left ?? 0)) });
    return true;
  };
  const pastedRef = useRef(pasted);
  pastedRef.current = pasted;
  // the offer goes as soon as the line is changed (typed on) or the cursor leaves it; edits elsewhere only move it
  const offerLine = useRef(0);
  useEffect(() => {
    if (!editor || !offer) return;
    offerLine.current = offer.line;
    const follow = ({ transaction }: { transaction: { docChanged: boolean; mapping: { map(pos: number): number } } }) => {
      if (transaction.docChanged) offerLine.current = transaction.mapping.map(offerLine.current);
      const line = offerLine.current;
      const node = editor.state.doc.nodeAt(line);
      const at = editor.state.selection.from;
      if (!isPastedLink(editor, line, offer.pasted) || !node || at < line || at > line + node.nodeSize) setOffer(null);
    };
    editor.on("transaction", follow);
    return () => { editor.off("transaction", follow); };
  }, [editor, offer]);

  // everything a save needs, read at the time it runs
  const state = useRef({
    base: start.base, savedTitle: props.article.title, savedBody: props.article.body,
    // the editor writes some markdown back its own way; opening an article must never store a change, so markdown
    // equal to what the editor made of the original body (or of the draft) stands for that body itself
    original: start.body, opened: undefined as string | undefined, title: start.title,
    /** the body as the editor closed, read before it is torn down */
    final: undefined as string | undefined,
    saving: null as Promise<void> | null, again: false, conflict: false, timer: 0,
  });
  state.current.title = title;

  const body = () => {
    const s = state.current;
    if (s.final !== undefined) return s.final;
    if (!editor || editor.isDestroyed) return s.original;
    const now = editor.getMarkdown();
    s.opened ??= now;
    return now === s.opened ? s.original : now;
  };
  const dirty = () => {
    const s = state.current;
    // the server trims a title, so "abc " is saved as "abc"
    return !s.conflict && ((s.title.trim() && s.title.trim() !== s.savedTitle) || body() !== s.savedBody);
  };

  /** the draft on this device follows what is typed: kept while it differs from the server, gone once saved */
  const keepDraft = () => {
    const s = state.current;
    window.clearTimeout(s.timer);
    const unsaved = dirty();
    if (unsaved || s.conflict) setDraftKept(writeDraft(deviceStorage(), props.article.id, { title: s.title, body: body(), base: s.base, at: Date.now() }));
    else dropDraft(deviceStorage(), props.article.id);
    return unsaved;
  };

  const save = (opts: { keepalive?: boolean } = {}): Promise<void> => {
    const s = state.current;
    if (s.saving) { s.again = true; return s.saving; }
    if (!dirty()) return Promise.resolve();
    // on this device before it is sent: a save that fails as the tab dies loses nothing
    keepDraft();
    const sent = { title: s.title.trim() ? s.title : undefined, body: body() };
    const patch = { base: s.base, ...sent };
    const keepalive = opts.keepalive && new TextEncoder().encode(JSON.stringify(patch)).length <= KEEPALIVE_MAX_BYTES;
    setStatus("saving");
    s.saving = api.updateArticle(props.article.id, patch, keepalive ? { keepalive: true } : {}).then(
      (saved) => {
        s.base = saved.version;
        s.savedTitle = saved.title;
        s.savedBody = sent.body;
        props.onSaved(saved);
        setStatus(keepDraft() ? "unsaved" : "saved");
      },
      (err) => {
        // the draft stays on this device either way
        if (err instanceof ApiError && err.status === 409) {
          // nothing more can be typed: what was typed so far is in the draft and on the screen to copy
          s.conflict = true;
          editor?.setEditable(false);
          setStatus("conflict");
          return;
        }
        setStatus(err instanceof ApiError && err.code === "quota_exceeded" ? "full" : "error");
      },
    ).finally(() => {
      s.saving = null;
      if (s.again) { s.again = false; void save(); }
    });
    return s.saving;
  };

  const changed = () => {
    const s = state.current;
    if (s.conflict) return;
    window.clearTimeout(s.timer);
    if (!dirty()) {
      if (!s.saving) setStatus("saved");
      dropDraft(deviceStorage(), props.article.id);
      return;
    }
    setStatus("unsaved");
    s.timer = window.setTimeout(keepDraft, DRAFT_MS);
  };

  /** the body is made markdown once the typing rests, not at every letter: that takes longer the longer the article */
  const typed = () => {
    const s = state.current;
    if (s.conflict) return;
    window.clearTimeout(s.timer);
    if (!s.saving) setStatus("unsaved");
    s.timer = window.setTimeout(() => { if (!keepDraft() && !s.saving) setStatus("saved"); }, DRAFT_MS);
  };

  useEffect(() => {
    if (!editor) return;
    state.current.opened = editor.getMarkdown();
    editor.on("update", typed);
    return () => { editor.off("update", typed); };
  }, [editor]);
  useEffect(changed, [title]);

  // layout cleanups run before the editor is torn down: what was typed last is read while it can still be
  useLayoutEffect(() => () => {
    if (editor && !editor.isDestroyed) state.current.final = body();
  }, [editor]);

  useEffect(() => {
    // closing the tab or reloading asks first while something is not on the server (the draft is kept either way)
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty() && !state.current.saving && uploads.current.size === 0) return;
      keepDraft();
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.clearTimeout(state.current.timer);
      // opening another article, or leaving the reader, saves what was typed; a save under way is followed by one
      // more with the final text (s.final), which `again` sends once it is done
      if (dirty()) keepDraft();
      void save({ keepalive: true });
    };
  }, [editor]);

  /** everything typed so far on the server: a save under way is followed by one for what was typed since */
  const saveAll = async () => {
    const s = state.current;
    await save();
    while (s.saving) await s.saving;
  };
  /** waits for the pictures being uploaded to go in; how many could not */
  const uploaded = async () => {
    let failed = 0;
    while (uploads.current.size) failed += (await Promise.all([...uploads.current])).reduce((a, b) => a + b, 0);
    return failed;
  };
  addLate.current = (src) => {
    const s = state.current;
    // the article is open again in an editor of its own: written there, not behind its back (which would conflict)
    const reopened = openEditors.get(props.article.id);
    if (reopened) return reopened(src);
    // one after another, after the save made as the editor closed
    late.current = late.current.then(async () => {
      while (s.saving) await s.saving;
      if (s.conflict || dirty()) return;
      const next = `${s.savedBody.trimEnd()}\n\n![](${src})\n`.trimStart();
      const saved = await api.updateArticle(props.article.id, { base: s.base, body: next });
      s.base = saved.version;
      s.savedBody = s.final = next;
      props.onSaved(saved);
    }).catch(() => {});
  };

  // AI 生成: what was typed is saved before a message leaves; while the agent works nothing can be typed; what it
  // wrote takes the place of what the editor has (the same as the server had, as it was saved before it began)
  if (props.control) {
    props.control.current = {
      async flush() {
        await uploaded();
        await saveAll();
        const s = state.current;
        if (s.conflict) return t("reader.conflictBeforeAi");
        if (dirty()) return t("reader.notSavedRetry");
        return null;
      },
      context() {
        if (!editor || editor.isDestroyed) return {};
        const { from, to } = editor.state.selection;
        if (from !== to) {
          const selection = selectionMarkdown(editor, { from, to });
          if (selection.trim()) return { selection: selection.slice(0, AGENT_MAX_SELECTION) };
        }
        const around = aroundCursor(editor, from);
        return { cursor: { before: around.before.slice(-AGENT_MAX_CURSOR), after: around.after.slice(0, AGENT_MAX_CURSOR) } };
      },
    };
  }
  const locked = !!props.locked;
  useEffect(() => {
    if (editor && !editor.isDestroyed && !state.current.conflict) editor.setEditable(!locked);
  }, [editor, locked]);
  const replaced = props.replaced;
  useEffect(() => {
    if (!editor || editor.isDestroyed || !replaced || replaced.id !== props.article.id) return;
    const s = state.current;
    if (replaced.version <= s.base || s.conflict) return;
    // something typed and not yet saved: not put away under the owner's hands, it is a conflict to settle
    if (dirty()) {
      s.conflict = true;
      editor.setEditable(false);
      keepDraft();
      setStatus("conflict");
      return;
    }
    s.base = replaced.version;
    s.savedTitle = replaced.title;
    s.savedBody = replaced.body;
    s.original = replaced.body;
    editor.commands.setContent(replaced.body, { contentType: "markdown", emitUpdate: false });
    s.opened = editor.getMarkdown();
    setTitle(replaced.title);
    state.current.title = replaced.title;
    dropDraft(deviceStorage(), props.article.id);
    setStatus("saved");
  }, [editor, replaced?.version]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (offer && e.key === "Escape") { e.preventDefault(); setOffer(null); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
  };
  const finishing = useRef(false);
  const done = async () => {
    if (finishing.current) return;
    finishing.current = true;
    try {
      const failed = await uploaded();
      await saveAll();
      // a picture that could not go in is said here; pressed again, 完成 leaves without it
      if (!failed && !dirty() && !state.current.conflict && editor && !editor.isDestroyed) props.onDone();
    } finally {
      finishing.current = false;
    }
  };

  const statusText = uploading ? t("reader.uploading") : status === "unsaved" && !draftKept ? t("reader.draftNotKept") : STATUS_TEXT[status];
  const actions = (
    <>
      <span className={`article-status status-${status}`} role="status" title={statusText}>
        {statusText}
      </span>
      <button type="button" className="primary" onClick={() => void done()} disabled={status === "conflict"}>{t("reader.done")}</button>
    </>
  );
  return (
    <div ref={box} className="article-editor" onKeyDown={onKeyDown}>
      <div className="article-editor-bar">
        {props.top ? props.top(actions) : <div className="article-editor-actions">{actions}</div>}
        {editor && <ArticleToolbar editor={editor} disabled={status === "conflict"} onPickFiles={() => picker.current?.click()}
          onBookmark={__TRIAL__ ? () => showSiteOnly("bookmark", editor.view.dom) : (url) => addBookmark(url)} />}
        <input ref={picker} type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple hidden aria-label={t("reader.uploadMedia")} onChange={(e) => {
          addImages(imagesOf(e.target.files));
          e.target.value = "";
        }} />
      </div>
      {uploadFailed > 0 && (
        <p className="article-upload-failed" role="alert">
          {uploadFull ? QUOTA_FULL : t("reader.uploadsFailed", { n: uploadFailed })}
        </p>
      )}
      {status === "conflict" && (
        <div className="article-conflict" role="alert">
          <p>{t("reader.conflictNote")}</p>
          <button type="button" onClick={props.onReload}>{t("reader.reloadLatest")}</button>
        </div>
      )}
      {newCard && (
        <NewCardPop query={newCard.query}
          onMade={(card) => { setNewCard(null); newCard.put(card); }}
          onClose={() => { setNewCard(null); editor?.commands.focus(); }} />
      )}
      {locked && <p className="article-agent-lock" role="status">{t("reader.aiEditing")}</p>}
      <input className="article-title-input" aria-label={t("reader.title")} value={title} placeholder={t("reader.untitled")} readOnly={status === "conflict" || locked}
        onChange={(e) => setTitle(e.target.value)} />
      <div className="article-body article-body-editing">
        <EditorContent editor={editor} />
      </div>
      {offer && (
        <div className="bookmark-offer" role="group" aria-label={t("reader.pastedUrl")} style={{ top: offer.top, left: offer.left }}
          onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="sm" onClick={() => { setOffer(null); editor?.commands.focus(); }}>{t("reader.textLink")}</button>
          <button type="button" className="sm primary" onClick={() => {
            if (editor && isPastedLink(editor, offerLine.current, offer.pasted)) addBookmark(offer.url, offerLine.current);
            else setOffer(null);
          }}>{t("reader.bookmark")}</button>
        </div>
      )}
    </div>
  );
}
