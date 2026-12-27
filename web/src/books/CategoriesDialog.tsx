import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BookCategoryRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";

const TAKEN = t("books.categoryTaken");
const FAILED = t("books.notSaved");

function failure(err: unknown): string {
  if (err instanceof ApiError && err.code === "category_taken") return TAKEN;
  if (err instanceof ApiError && err.code === "invalid_name") return t("books.nameInvalid");
  return FAILED;
}

/**
 * 管理類型 (2026-11-25): the shelf's categories, in its order: added, renamed (with every book in it), moved up and down,
 * deleted (its books to 未分類 or another category). A modal <dialog>, closed by Escape, a press outside it or 完成.
 */
export function CategoriesDialog({ categories, onChanged, onBooksChanged, onClose }: {
  /** with how many books each has, as the server counted them */
  categories: BookCategoryRecord[];
  /** the list as it is now */
  onChanged(list: BookCategoryRecord[]): void;
  /** books were renamed or moved to another category */
  onBooksChanged(): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [added, setAdded] = useState("");
  const [deleting, setDeleting] = useState<BookCategoryRecord | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); before?.focus?.(); };
  }, []);

  const reload = () => api.listBookCategories().then(onChanged, () => {});
  // how many books each has as the server counts them now (a book added in another tab, one still loading here)
  useEffect(() => { void reload(); }, []);

  async function step(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(failure(err));
      // what changed meanwhile (another tab) shows
      if (err instanceof ApiError && (err.status === 404 || err.code === "category_order_changed")) void reload();
    } finally {
      setBusy(false);
    }
  }

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!added.trim()) return;
    void step(async () => {
      const made = await api.createBookCategory(added);
      onChanged([...categories, made]);
      setAdded("");
    });
  };

  const rename = (e: FormEvent, category: BookCategoryRecord) => {
    e.preventDefault();
    if (!name.trim() || name.trim() === category.name) { setRenaming(null); return; }
    void step(async () => {
      const next = await api.renameBookCategory(category.id, name);
      onChanged(categories.map((c) => (c.id === next.id ? next : c)));
      setRenaming(null);
      onBooksChanged();
    });
  };

  const move = (index: number, by: -1 | 1) => step(async () => {
    const ids = categories.map((c) => c.id);
    [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!];
    onChanged(await api.orderBookCategories(ids));
  });

  const remove = (category: BookCategoryRecord, into?: string) => step(async () => {
    await api.deleteBookCategory(category.id, into || undefined);
    onChanged(categories.filter((c) => c.id !== category.id));
    setDeleting(null);
    if (category.books) {
      onBooksChanged();
      // the one they went to has them now
      void reload();
    }
  });

  const ask = (category: BookCategoryRecord) => {
    setError(null);
    if (!category.books) { void remove(category); return; }
    setMoveTo("");
    setDeleting(category);
  };

  // a press on the backdrop is a press on the dialog itself (the content fills it); closedby="any" does this where it is known
  const outside = (e: React.MouseEvent) => { if (e.target === e.currentTarget) dialog.current?.close(); };

  return (
    <dialog ref={dialogLeaves} className="modal categories-dialog" aria-labelledby="categories-title"
      {...{ closedby: "any" }} onClose={onClose} onClick={outside}
      // Escape while asking where a deleted category's books go: back to the list, not out of it
      onCancel={(e) => { if (deleting) { e.preventDefault(); setDeleting(null); setError(null); } }}>
      {deleting ? (
        <form className="categories-body" onSubmit={(e) => { e.preventDefault(); void remove(deleting, moveTo); }}>
          <h2 id="categories-title">{t("books.deleteCategoryOf", { name: deleting.name })}</h2>
          <p>{t("books.categoryMoveNote", { n: deleting.books })}</p>
          <label className="modal-field"><span>{t("books.moveTo")}</span>
            <select autoFocus value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">{t("books.uncategorized")}</option>
              {categories.filter((c) => c.id !== deleting.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <p className="muted">{t("books.blogCategoryNote")}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" disabled={busy} onClick={() => { setDeleting(null); setError(null); }}>{t("ui.cancel")}</button>
            <button type="submit" className="danger" disabled={busy}>{t("books.deleteCategory")}</button>
          </div>
        </form>
      ) : (
        <div className="categories-body">
          <h2 id="categories-title">{t("books.manageCategories")}</h2>
          <p className="muted">{t("books.categoriesNote")}</p>
          {categories.length === 0
            ? <p className="muted">{t("books.noCategories")}</p>
            : (
              <ul className="categories-list">
                {categories.map((c, i) => (
                  <li key={c.id}>
                    {renaming === c.id ? (
                      <form className="categories-rename" onSubmit={(e) => rename(e, c)}>
                        <input autoFocus aria-label={t("books.newNameOf", { name: c.name })} value={name} disabled={busy}
                          onChange={(e) => setName(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setRenaming(null); } }} />
                        <button type="submit" className="sm" disabled={busy}>{t("ui.save")}</button>
                      </form>
                    ) : (
                      <button type="button" className="categories-name" aria-label={t("books.renameOf", { name: c.name })}
                        onClick={() => { setRenaming(c.id); setName(c.name); setError(null); }}>{c.name}</button>
                    )}
                    <span className="muted categories-count">{t("books.countOf", { n: c.books })}</span>
                    <button type="button" className="icon sm" aria-label={t("books.moveUpOf", { name: c.name })} disabled={busy || i === 0}
                      onClick={() => void move(i, -1)}>↑</button>
                    <button type="button" className="icon sm" aria-label={t("books.moveDownOf", { name: c.name })} disabled={busy || i === categories.length - 1}
                      onClick={() => void move(i, 1)}>↓</button>
                    <button type="button" className="icon sm categories-delete" aria-label={t("books.deleteOf", { name: c.name })} disabled={busy}
                      onClick={() => ask(c)}>✕</button>
                  </li>
                ))}
              </ul>
            )}
          <form className="categories-add" onSubmit={add}>
            <input aria-label={t("books.newCategoryName")} placeholder={t("books.newCategoryName")} value={added} onChange={(e) => setAdded(e.target.value)} />
            <button type="submit" disabled={busy || !added.trim()}>{t("books.add")}</button>
          </form>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="primary" onClick={() => dialog.current?.close()}>{t("books.done")}</button>
          </div>
        </div>
      )}
    </dialog>
  );
}
