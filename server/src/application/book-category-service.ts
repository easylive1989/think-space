import type { BookCategoryRecord } from "@think/shared";
import { DomainError } from "../domain/errors";
import { missingCategories, newCategory, orderCategories, renameCategory, type BookCategory } from "../domain/book-category";
import type { BookCategoryRepository } from "../domain/repositories";
import type { UnitOfWork } from "./unit-of-work";

/**
 * The shelf's categories (類型), in the owner's order (2026-11-25). Only the owner reaches these (the HTTP layer answers
 * everyone else with the same 401). A book keeps its category's name: renaming and deleting change the books in it.
 */
export interface BookCategoryService {
  /** every category, a book's that is not one yet taken in after the others */
  list(): BookCategoryRecord[];
  /** throws DomainError "invalid_name" or "category_taken" */
  create(name: string): BookCategoryRecord;
  /** with every book in it; undefined for a missing one. Throws DomainError "invalid_name" or "category_taken" */
  rename(id: string, name: string): BookCategoryRecord | undefined;
  /** throws DomainError "category_order_changed" unless `ids` are every category, once */
  reorder(ids: string[]): BookCategoryRecord[];
  /**
   * false for a missing one; its books go to `moveTo` (another category), else have none. Throws DomainError
   * "category_not_found" when `moveTo` is not another category
   */
  remove(id: string, moveTo?: string): boolean;
}


export function createBookCategoryService(deps: { uow: UnitOfWork; categories: BookCategoryRepository; newId: () => string }): BookCategoryService {
  const { uow, categories } = deps;
  const records = (list: BookCategory[]) => {
    const counts = categories.counts();
    return list.map(({ id, name }): BookCategoryRecord => ({ id, name, books: counts.get(name) ?? 0 }));
  };
  const record = (c: BookCategory) => records([c])[0]!;
  // a category a book was given some other way (the CLI, a page from before) is one too
  const current = () => {
    const list = categories.list();
    const missing = missingCategories(list, categories.usedNames(), deps.newId);
    for (const c of missing) categories.add(c);
    return [...list, ...missing];
  };
  return {
    list: () => uow.run(() => records(current())),
    create: (name) => uow.run(() => {
      const category = newCategory(deps.newId(), name, current());
      categories.add(category);
      return record(category);
    }),
    rename: (id, name) => uow.run(() => {
      const list = current();
      const before = list.find((c) => c.id === id);
      if (!before) return undefined;
      const after = renameCategory(before, name, list);
      if (after.name !== before.name) {
        categories.save(after);
        categories.recategorize(before.name, after.name);
      }
      return record(after);
    }),
    reorder: (ids) => uow.run(() => {
      const ordered = orderCategories(current(), ids);
      for (const c of ordered) categories.save(c);
      return records(ordered);
    }),
    remove: (id, moveTo) => uow.run(() => {
      const list = current();
      const gone = list.find((c) => c.id === id);
      if (!gone) return false;
      const into = moveTo === undefined ? undefined : list.find((c) => c.id === moveTo && c.id !== id);
      if (moveTo !== undefined && !into) throw new DomainError("category_not_found");
      categories.remove(id);
      categories.recategorize(gone.name, into?.name ?? null);
      return true;
    }),
  };
}
