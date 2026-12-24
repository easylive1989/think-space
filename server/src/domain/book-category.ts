import { DomainError } from "./errors";

/**
 * A category (類型) of the shelf, in the order the owner set (2026-11-25): the shelf has a section each, in this order,
 * 未分類 (no category) last. A book keeps its category's name, so the blog's 書架 reads it as before.
 */
export interface BookCategory { id: string; name: string; position: number }

export const CATEGORY_MAX = 200;
/** the books without a category; not a name a category may have */
export const UNSORTED = "未分類";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** a category's name as kept: one line, at most 200 characters; undefined when blank or 未分類 */
export function categoryName(s: string): string | undefined {
  const name = Array.from(oneLine(s)).slice(0, CATEGORY_MAX).join("");
  return name && name !== UNSORTED ? name : undefined;
}

function checked(name: string, others: readonly BookCategory[]): string {
  const clean = categoryName(name);
  if (!clean) throw new DomainError("invalid_name");
  if (others.some((c) => c.name === clean)) throw new DomainError("category_taken");
  return clean;
}

/** a new one after the others; throws DomainError "invalid_name" or "category_taken" */
export function newCategory(id: string, name: string, list: readonly BookCategory[]): BookCategory {
  return { id, name: checked(name, list), position: list.reduce((max, c) => Math.max(max, c.position + 1), 0) };
}

/** throws DomainError "invalid_name" or "category_taken" (another one has it) */
export function renameCategory(current: BookCategory, name: string, list: readonly BookCategory[]): BookCategory {
  return { ...current, name: checked(name, list.filter((c) => c.id !== current.id)) };
}

/** the order the owner set; throws DomainError "category_order_changed" unless `ids` are every one of them, once */
export function orderCategories(list: readonly BookCategory[], ids: readonly string[]): BookCategory[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  if (ids.length !== list.length || new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id))) {
    throw new DomainError("category_order_changed");
  }
  return ids.map((id, position) => ({ ...byId.get(id)!, position }));
}

/** the names books have that are no category yet (one given some other way: the CLI, an old page), after the others */
export function missingCategories(list: readonly BookCategory[], used: readonly string[], newId: () => string): BookCategory[] {
  const known = new Set(list.map((c) => c.name));
  let next = list.reduce((max, c) => Math.max(max, c.position + 1), 0);
  const added: BookCategory[] = [];
  for (const raw of used) {
    const name = categoryName(raw);
    if (!name || known.has(name)) continue;
    known.add(name);
    added.push({ id: newId(), name, position: next++ });
  }
  return added;
}
