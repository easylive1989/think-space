import { saveLibrary, type Library } from "../domain/library";
import type { LibraryRepository } from "../domain/repositories";
import type { UnitOfWork } from "./unit-of-work";

/** Use cases on the owner's Excalidraw library: the owner's alone (the HTTP layer checks who is asking). */
export interface LibraryService {
  get(): Library;
  /** written whole when `base` is the stored version; otherwise nothing is written and the stored library comes back */
  save(items: unknown[], base: number): { ok: true; library: Library } | { ok: false; current: Library };
}

export function createLibraryService(deps: { uow: UnitOfWork; library: LibraryRepository; now: () => number }): LibraryService {
  const { uow, library } = deps;
  return {
    get: () => library.get(),
    save(items, base) {
      const now = deps.now();
      return uow.run(() => {
        const result = saveLibrary(library.get(), items, base, now);
        if (result.ok) library.save(result.library);
        return result;
      });
    },
  };
}
