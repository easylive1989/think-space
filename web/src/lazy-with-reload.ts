import { lazy, type ComponentType, type LazyExoticComponent } from "react";

const FLAG = "think.reloadedForChunk";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** reading window.sessionStorage itself can throw when site data is blocked */
function safeSessionStorage(): Store {
  try {
    return window.sessionStorage;
  } catch {
    const blocked = () => { throw new Error("sessionStorage unavailable"); };
    return { getItem: blocked, setItem: blocked, removeItem: blocked };
  }
}

/**
 * A tab opened before a deploy asks for chunks the new build no longer has. Reload once to pick up
 * the new build (and keep showing the loading state meanwhile); a second failure is a real error.
 */
export function reloadOnChunkError<T>(
  load: () => Promise<{ default: T }>,
  storage: Store = safeSessionStorage(),
  reload: () => void = () => window.location.reload(),
): () => Promise<{ default: T }> {
  return async () => {
    let mod: { default: T };
    try {
      mod = await load();
    } catch (err) {
      // without a place to remember the reload (storage blocked), reloading could loop: show the error instead
      let reloadedBefore = true;
      try {
        reloadedBefore = storage.getItem(FLAG) !== null;
        if (!reloadedBefore) storage.setItem(FLAG, "1");
      } catch { /* storage unavailable */ }
      if (reloadedBefore) throw err;
      reload();
      return new Promise<never>(() => {});
    }
    try { storage.removeItem(FLAG); } catch { /* storage unavailable */ }
    return mod;
  };
}

export function lazyWithReload<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  return lazy(reloadOnChunkError(load));
}
