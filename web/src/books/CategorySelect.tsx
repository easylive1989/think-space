import { useRef, useState, type KeyboardEvent } from "react";
import type { BookCategoryRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { t } from "../i18n";
import { isImeKey } from "../ui/ime";

/** the option that turns the select into a box for a new category's name */
const NEW = "\u0000new";

/**
 * A book's category (類型): one of the shelf's ("" is 未分類), or a new one, typed and added on the spot (the shelf's
 * list grows by it). A name typed that is a category already is that one.
 */
export function CategorySelect({ id, value, categories, onChange, onBlur, onAdded, disabled, autoFocus }: {
  id?: string; value: string; categories: string[];
  onChange(name: string): void;
  onBlur?(): void;
  /** a category was added to the shelf */
  onAdded?(category: BookCategoryRecord): void;
  disabled?: boolean; autoFocus?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const select = useRef<HTMLSelectElement>(null);
  // a category a book has that the list does not (yet) is still shown as chosen
  const shown = value && !categories.includes(value) ? [...categories, value] : categories;

  const close = () => {
    setAdding(false);
    setName("");
    setError(null);
    requestAnimationFrame(() => select.current?.focus());
  };

  async function add() {
    const typed = name.trim();
    if (!typed || busy) return;
    if (categories.includes(typed)) { onChange(typed); close(); return; }
    setBusy(true);
    setError(null);
    try {
      const made = await api.createBookCategory(typed);
      onAdded?.(made);
      onChange(made.name);
      close();
    } catch (err) {
      // one by that name already (added elsewhere since, or typed with other spaces): that one
      if (err instanceof ApiError && err.code === "category_taken") { onChange(typed.replace(/\s+/g, " ")); close(); return; }
      setError(err instanceof ApiError && err.code === "invalid_name" ? t("books.nameInvalid") : t("books.addCategoryFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (adding) {
    // its own Enter (not the form's around it); not while an input method is still composing the words
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && !isImeKey(e)) { e.preventDefault(); void add(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    };
    return (
      <span className="category-new">
        <input id={id} autoFocus aria-label={t("books.newCategoryName")} placeholder={t("books.newCategoryName")} value={name} disabled={busy}
          onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} />
        <button type="button" className="sm" disabled={busy || !name.trim()} onClick={() => void add()}>{t("books.add")}</button>
        <button type="button" className="sm" disabled={busy} onClick={close}>{t("ui.cancel")}</button>
        {error && <span className="error" role="alert">{error}</span>}
      </span>
    );
  }
  return (
    <select ref={select} id={id} value={value} disabled={disabled} autoFocus={autoFocus} onBlur={onBlur}
      onChange={(e) => (e.target.value === NEW ? setAdding(true) : onChange(e.target.value))}>
      <option value="">{t("books.uncategorized")}</option>
      {shown.map((c) => <option key={c} value={c}>{c}</option>)}
      <option value={NEW}>{t("books.addCategory")}</option>
    </select>
  );
}
