import { isQuotaFull, QUOTA_FULL } from "../api/quota";
import { useEffect, useLayoutEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import type { ArticleListItem, EbookRecord, BookEdit, BookRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { SiteHeader } from "../pages/SiteHeader";
import { coverFor, coverUrl } from "../pages/book-cover";
import { Menu } from "../ui/Menu";
import { MoreIcon } from "../reader/icons";
import { aheadOf, takeAheadOf } from "../shell/ahead";
import { keptOf } from "../ui/kept";
import { bookHref, bookPageHref, formatName, readLabel } from "./shelf";
import { sendEbook } from "./upload";
import { NotesPicker, type Notes } from "./NotesPicker";
import { CategorySelect } from "./CategorySelect";
import { Loading } from "../ui/Loading";
import { BACK, backTo } from "../shell/places";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";
import { isImeKey } from "../ui/ime";

/** a book on the shelf without a file: what is known about it and its reading notes, not a reader (owner only) */
export function BookPage({ params }: { params: { id?: string } }) {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  if (!owner) {
    return (
      <>
        <SiteHeader title={t("books.books")} />
        <main className="page"><p>{t("books.ownerOnly")}<Link href="/login" className="button-link sm">{t("ui.login")}</Link></p></main>
      </>
    );
  }
  return <Book id={params.id ?? ""} key={params.id} />;
}

/** the fields saved on their own as they are left (a blur, Enter, or a pause in the slider) */
type Field = "title" | "author" | "category" | "percent" | "finishedMonth";
const FIELDS: readonly Field[] = ["title", "author", "category", "percent", "finishedMonth"];
type Draft = Record<Field, string>;
/** where a message shows: by a field, or by the part of the page it is about */
type Place = Field | "cover" | "file" | "notes" | "delete";
type Status = { saved: true } | { error: string };

const draftOf = (b: BookRecord): Draft => ({
  title: b.title, author: b.author ?? "", category: b.category ?? "", percent: String(b.percent),
  finishedMonth: b.finishedMonth ?? "",
});

const orNull = (s: string) => (s.trim() ? s.trim() : null);
const percentOf = (s: string) => Math.min(100, Math.max(0, Math.round(Number(s) || 0)));

/** what a field's text is saved as */
function editOf(field: Field, value: string): BookEdit {
  switch (field) {
    case "title": return { title: value.trim() };
    case "percent": return { percent: percentOf(value) };
    default: return { [field]: orNull(value) };
  }
}

const ERRORS: Record<string, string> = {
  invalid_month: t("books.monthFormat"),
  no_such_article: t("books.notesMissing"),
};

const SAVED_FOR_MS = 2000;
/** the slider saves once they rest this long; the other fields when they are left */
const PAUSE_MS = 600;

function Book({ id }: { id: string }) {
  const [, navigate] = useLocation();
  const [book, setBookState] = useState<BookRecord | null | undefined>(() => aheadOf<BookRecord>(bookHref(id)));
  const [draft, setDraftState] = useState<Draft | null>(() => (book ? draftOf(book) : null));
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  /** the shelf's e-books, its own file among them */
  const [ebooks, setEbooks] = useState<EbookRecord[]>(() => keptOf("books") ?? []);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [status, setStatus] = useState<Partial<Record<Place, Status>>>({});
  /** said once at the top: the book was changed elsewhere, and what is shown now is that */
  const [notice, setNotice] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);

  // what the saves read, as they run one after another, each from the version the one before it left
  const bookRef = useRef(book);
  const draftRef = useRef(draft);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** saves on their way */
  const unsent = useRef(0);
  /** sends every field that differs from what is saved */
  const saveAll = useRef(() => {});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const setBook = (b: BookRecord | null) => { bookRef.current = b; setBookState(b); };
  const setDraft = (d: Draft) => { draftRef.current = d; setDraftState(d); };
  const show = (b: BookRecord) => { setBook(b); setDraft(draftOf(b)); };

  const later = (key: string, ms: number, run: () => void) => {
    clearTimeout(timers.current.get(key));
    timers.current.set(key, setTimeout(() => { timers.current.delete(key); run(); }, ms));
  };
  const say = (place: Place, s: Status | undefined) => {
    setStatus((all) => ({ ...all, [place]: s }));
    if (s && "saved" in s) later(`said:${place}`, SAVED_FOR_MS, () => setStatus((all) => ({ ...all, [place]: undefined })));
  };

  useEffect(() => {
    let alive = true;
    const came = !!bookRef.current;
    // (drawn already: typing may have begun)
    (takeAheadOf<BookRecord>(bookHref(id)) ?? api.getBook(id)).then((b) => { if (alive && !came) show(b); }, () => { if (alive) setBook(null); });
    api.listEbooks().then((list) => { if (alive) setEbooks(list); }, () => {});
    api.listBookCategories().then((list) => { if (alive) setCategories(list.map((c) => c.name)); }, () => {});
    api.listArticles().then((list) => { if (alive) setArticles([...list].sort((a, b) => b.updatedAt - a.updatedAt)); }, () => {});
    const all = timers.current;
    return () => { alive = false; for (const timer of all.values()) clearTimeout(timer); };
  }, [id]);

  // going back, or the tab closed or put away, with a field still being typed in: no blur comes, so what is in it is
  // sent now; and the tab asks first while something is not saved
  useLayoutEffect(() => {
    const send = () => saveAll.current();
    const hidden = () => { if (document.visibilityState === "hidden") send(); };
    const ask = (e: BeforeUnloadEvent) => {
      send();
      if (unsent.current > 0) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("pagehide", send);
    window.addEventListener("beforeunload", ask);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", send);
      window.removeEventListener("beforeunload", ask);
      document.removeEventListener("visibilitychange", hidden);
      send();
    };
  }, []);

  if (book === undefined) return <><SiteHeader title={t("books.books")} /><main><Loading /></main></>;
  if (book === null || !draft) {
    return <><SiteHeader title={t("books.books")} /><main className="page"><p>{t("books.bookMissing")}<Link href="/books" className="button-link sm">{t("books.backToBooks")}</Link></p></main></>;
  }

  /** one change at a time, in order, each from the version the last one left */
  function run<T>(task: () => Promise<T>): Promise<T | undefined> {
    const next = queue.current.then(task, task);
    queue.current = next.catch(() => {});
    return next;
  }

  /** a 409: the book changed elsewhere; what is shown becomes the server's, typing included */
  function changedElsewhere(err: ApiError) {
    const current = (err.body as { current?: BookRecord } | null)?.current;
    if (current) show(current);
    setStatus({});
    setNotice(t("books.changedElsewhere"));
  }

  /** saves a field if it is not what is saved; a field still typed in since keeps what is typed */
  function commit(field: Field) {
    clearTimeout(timers.current.get(`save:${field}`));
    const typed = draftRef.current?.[field];
    const saved = bookRef.current ? draftOf(bookRef.current)[field] : undefined;
    if (typed === undefined || saved === undefined) return;
    if (field === "title" && !typed.trim()) return say("title", { error: t("books.titleRequired") });
    const edit = editOf(field, typed);
    if (JSON.stringify(edit) === JSON.stringify(editOf(field, saved))) {
      if (status[field] && "error" in status[field]!) say(field, undefined);
      return;
    }
    unsent.current++;
    void run(async () => {
      const current = bookRef.current;
      if (!current) { unsent.current--; return; }
      try {
        const next = await api.editBook(current.id, current.version, edit, { keepalive: true });
        setBook(next);
        const now = draftRef.current;
        // what the server keeps shows, unless the field changed again meanwhile
        if (now && now[field] === typed) setDraft({ ...now, [field]: draftOf(next)[field] });
        say(field, { saved: true });
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) changedElsewhere(err);
        else if (err instanceof ApiError && err.status === 404) setBook(null);
        else say(field, { error: err instanceof ApiError ? ERRORS[err.code] ?? t("books.notSaved") : t("books.notSaved") });
      } finally {
        unsent.current--;
      }
    });
  }

  saveAll.current = () => {
    for (const field of FIELDS) if (field !== "title" || draftRef.current?.title.trim()) commit(field);
  };

  const type = (field: Field, value: string, pause?: boolean) => {
    if (!draftRef.current) return;
    setDraft({ ...draftRef.current, [field]: value });
    if (status[field] && "error" in status[field]!) say(field, undefined);
    if (pause) later(`save:${field}`, PAUSE_MS, () => commit(field));
  };
  /** a text field: saved when left or on Enter; Escape puts back what is saved */
  const textField = (field: Field) => ({
    value: draft[field],
    "aria-invalid": status[field] && "error" in status[field]! ? true : undefined,
    onChange: (e: { target: { value: string } }) => type(field, e.target.value),
    onBlur: () => commit(field),
    onKeyDown: (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (isImeKey(e)) return;
      if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
      if (e.key === "Escape" && bookRef.current) { type(field, draftOf(bookRef.current)[field]); say(field, undefined); }
    },
  });

  /** a change that is not typed (notes, cover, the file): its own message by its own part of the page */
  async function act(place: Place, task: () => Promise<void>, failed: (err: unknown) => string) {
    setBusy(true);
    say(place, undefined);
    try {
      await run(task);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) changedElsewhere(err);
      else if (err instanceof ApiError && err.status === 404) setBook(null);
      else say(place, { error: failed(err) });
    } finally {
      setBusy(false);
    }
  }

  const linked = book.bookId ? ebooks.find((b) => b.id === book.bookId) : undefined;
  const cover = book.coverFileId ?? linked?.coverFileId;
  const notes: Notes = book.notesArticleId ? { kind: "article", id: book.notesArticleId } : undefined;

  const pickNotes = (n: Notes) => act("notes", async () => {
    const current = bookRef.current!;
    const edit: BookEdit = { notesArticleId: n ? n.id : null };
    setBook(await api.editBook(current.id, current.version, edit));
    say("notes", { saved: true });
  }, (err) => (err instanceof ApiError ? ERRORS[err.code] ?? t("books.notesNotSaved") : t("books.notesNotSaved")));

  // its version stays, so what is being typed is kept
  const setCover = (file: File) => act("cover", async () => {
    setBook(await api.setBookCover(bookRef.current!.id, file));
  }, (err) => (isQuotaFull(err) ? QUOTA_FULL : err instanceof ApiError && err.status === 413 ? t("books.imageTooBig") : t("books.coverFailed")));

  /** read like any upload (its title, author and cover), and made this book's file by the server */
  const upload = (file: File) => act("file", async () => {
    try {
      const sent = await sendEbook(file, bookRef.current!.id, setSending);
      if (!sent.ok) return say("file", { error: sent.message });
      const { result } = sent;
      setEbooks((list) => (list.some((b) => b.id === result.book.id) ? list : [result.book, ...list]));
      setBook(result.listed);
    } finally {
      setSending(null);
    }
  }, () => t("books.uploadFailed"));

  const takeFileOff = async () => {
    if (!(await confirmFirst(t("books.removeEbookConfirm"), t("books.removeEbook")))) return;
    void act("file", async () => { setBook(await api.unlinkEbook(bookRef.current!.id)); }, () => t("books.removeFailed"));
  };

  async function remove() {
    const current = bookRef.current;
    if (!current) return;
    const ask = current.bookId
      ? t("books.deleteWithEbook", { title: current.title })
      : t("books.deleteBook", { title: current.title });
    if (!(await confirmFirst(ask, t("ui.delete")))) return;
    try {
      await run(() => api.deleteBook(current.id));
      navigate(backTo("/books"), { state: BACK });
    } catch {
      say("delete", { error: t("books.deleteFailed") });
    }
  }

  const message = (place: Place) => {
    const s = status[place];
    return s && "error" in s ? <p className="field-error" role="alert">{s.error}</p> : null;
  };
  const savedMark = (place: Place) => <SavedMark shown={!!status[place] && "saved" in status[place]!} />;

  return (
    <>
      <SiteHeader title={book.title} />
      <main className="page-main listed-book">
        <Link href={backTo("/books")} state={BACK} className="listed-book-back">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m12 15-5-5 5-5" /></svg>{t("books.books")}</Link>
        {notice && (
          <p className="listed-book-notice" role="alert">
            {notice}
            <button type="button" className="ghost sm" onClick={() => setNotice(null)}>{t("books.gotIt")}</button>
          </p>
        )}
        <div className="listed-book-layout">
          <aside className="listed-book-side">
            <div className="listed-book-cover">
              <div className="listed-book-cover-art">
                <div data-grown="" className={`book-cover${cover ? " has-image" : ""}`} style={cover ? undefined : coverFor(book.id)}>
                  {cover
                    ? <img className="cover-image" src={coverUrl(cover)} alt={t("books.coverOf", { title: book.title })} decoding="async" />
                    : <span className="book-title">{book.title}</span>}
                </div>
                <button type="button" className="listed-book-cover-button" disabled={busy} onClick={() => picker.current?.click()}>
                  <CameraIcon />{book.coverFileId ? t("books.changeCover") : t("books.uploadCover")}
                </button>
              </div>
              <input ref={picker} type="file" accept="image/*" hidden aria-label={t("books.pickCover")}
                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void setCover(file); }} />
              {message("cover")}
            </div>

            <section className="listed-book-card listed-book-file" aria-label={t("books.ebookFile")}>
              {linked
                ? <>
                  <div className="listed-book-file-row">
                    <span className="badge">{formatName(linked.format)}</span>
                    <span className="listed-book-file-text">{t("books.ebookLabel", { state: readLabel(linked) })}</span>
                    <Menu label={t("books.ebookOptions")} className="listed-book-file-menu"
                      items={[{ label: t("books.removeEbook"), danger: true, run: takeFileOff }]}><MoreIcon /></Menu>
                  </div>
                  <Link href={bookPageHref(linked.id)} className="button-link primary"><OpenBookIcon />{t("books.openReader")}</Link>
                </>
                : <>
                  <div className="listed-book-file-row">
                    <span className="listed-book-file-text muted">{t("books.noEbook")}</span>
                  </div>
                  <button type="button" disabled={busy} onClick={() => filePicker.current?.click()}>
                    {sending ?? t("books.uploadEbook")}
                  </button>
                  <span className="listed-book-hint">{t("books.ebookHint")}</span>
                </>}
              <input ref={filePicker} type="file" accept=".pdf,.epub,application/pdf,application/epub+zip" hidden aria-label={t("books.pickEbook")}
                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file); }} />
              {message("file")}
            </section>
          </aside>
          <div className="listed-book-main">
            <div className="listed-book-head">
              <div className="listed-book-line">
                {/* a long name wraps: the box grows with a hidden copy of its text (the ::after) */}
              <h1 className="listed-book-title-wrap" data-value={draft.title}>
                <textarea className="listed-book-title" aria-label={t("books.title")} rows={1} {...textField("title")} />
              </h1>
                {savedMark("title")}
              </div>
              {message("title")}
              <div className="listed-book-line">
                <input className="listed-book-author" aria-label={t("books.author")} placeholder={t("books.author")} {...textField("author")} />
                {savedMark("author")}
              </div>
              {message("author")}
            </div>

            <div className="listed-book-fields">
              <Row label={t("books.category")} mark={savedMark("category")} error={message("category")}>
                {(fieldId) => (
                  <CategorySelect id={fieldId} value={draft.category} categories={categories}
                    // saved once it rests (arrow keys go through the options one change at a time) or is left
                    onChange={(name) => type("category", name, true)} onBlur={() => commit("category")}
                    onAdded={(c) => setCategories((list) => (list.includes(c.name) ? list : [...list, c.name]))} />
                )}
              </Row>
              <Row label={t("books.progress")} mark={savedMark("percent")} error={message("percent")}>
                {(fieldId) => (
                  <span className="listed-book-progress">
                    <input id={fieldId} type="range" min={0} max={100} step={1} value={percentOf(draft.percent)}
                      onChange={(e) => type("percent", e.target.value, true)} onBlur={() => commit("percent")} />
                    <output htmlFor={fieldId}>{percentOf(draft.percent)}%</output>
                  </span>
                )}
              </Row>
              <Row label={t("books.finishedMonth")} mark={savedMark("finishedMonth")} error={message("finishedMonth")}>
                {(fieldId) => (
                  <input id={fieldId} type="month" {...textField("finishedMonth")}
                    onChange={(e) => type("finishedMonth", e.target.value, /^(\d{4}-\d{2})?$/.test(e.target.value))} />
                )}
              </Row>
              <Row label={t("books.notes")} mark={savedMark("notes")} error={message("notes")} plain>
                {() => <NotesPicker notes={notes} articles={articles} busy={busy} onPick={(n) => void pickNotes(n)} />}
              </Row>
            </div>

            <div className="listed-book-danger">
              <button type="button" className="danger" onClick={() => void remove()}>{t("books.deleteThisBook")}</button>
              {message("delete")}
            </div>
          </div>
        </div>
      </main>
    </>
  );
}

/** a field's line: its name, the field, the ✓ that shows a moment after it is saved, and what went wrong under it */
function Row({ label, mark, error, plain, children }: {
  /** plain: the control names itself (the notes picker), so the name is not a label for it */
  label: string; mark: ReactNode; error: ReactNode; plain?: boolean; children: (id: string) => ReactNode;
}) {
  const fieldId = useId();
  const className = "listed-book-label";
  return (
    <>
      {plain ? <span className={className}>{label}</span> : <label className={className} htmlFor={fieldId}>{label}</label>}
      <div className="listed-book-value">
        <div className="listed-book-control">{children(fieldId)}{mark}</div>
        {error}
      </div>
    </>
  );
}

/** "已儲存", shown for a moment; always there (empty) so a screen reader hears it appear */
function SavedMark({ shown }: { shown: boolean }) {
  return (
    <span className={`saved-mark${shown ? " shown" : ""}`} role="status">
      {shown && <><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m4 10.5 4 4 8-9" /></svg>{t("books.saved")}</>}
    </span>
  );
}

const CameraIcon = () => (
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3.5H8L6.2 6H3.5A1.5 1.5 0 0 0 2 7.5v7.5a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 18 15V7.5A1.5 1.5 0 0 0 16.5 6h-2.7z" /><circle cx="10" cy="11" r="2.8" />
  </svg>
);

const OpenBookIcon = () => (
  <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M10 5.5C8.5 4.5 6 4 3 4.2v11c3-.2 5.5.3 7 1.3 1.5-1 4-1.5 7-1.3v-11c-3-.2-5.5.3-7 1.3zM10 5.5v11" />
  </svg>
);
