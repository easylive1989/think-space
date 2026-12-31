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

/** whether the server answers at all (the browser's own onLine also says yes on a network that leads nowhere) */
const siteReachable = () => fetch("/api/auth/me", { cache: "no-store" }).then(() => true, () => false);

/**
 * A tab opened before a deploy asks for chunks the new build no longer has. Reload once to pick up
 * the new build (and keep showing the loading state meanwhile); a second failure is a real error.
 */
export function reloadOnChunkError<T>(
  load: () => Promise<{ default: T }>,
  storage: Store = safeSessionStorage(),
  reload: () => void = () => window.location.reload(),
  reachable: () => Promise<boolean> = siteReachable,
): () => Promise<{ default: T }> {
  return async () => {
    let mod: { default: T };
    try {
      mod = await load();
    } catch (err) {
      // no deploy but no network: a reload would only take away the page that is here
      if (!(await reachable())) throw err;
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

export type PreloadableComponent<T extends ComponentType<any>> = LazyExoticComponent<T> & {
  /** downloads it ahead (it never fails: what did not come is asked for again when it is drawn) */
  preload(): Promise<void>;
  /** whether it is here already */
  loaded(): boolean;
};

/** a lazy component; one downloaded ahead is drawn at once, without its Suspense's fallback in between */
export function lazyWithReload<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): PreloadableComponent<T> {
  let ready: { default: T } | undefined;
  let coming: Promise<void> | undefined;
  const whenDrawn = reloadOnChunkError(load);
  const Lazy = lazy(() => {
    if (!ready) return whenDrawn();
    // React takes a thenable that answers at once as already loaded
    const mod = ready;
    return { then: (resolve: (m: { default: T }) => void) => resolve(mod) } as unknown as Promise<{ default: T }>;
  });
  return Object.assign(Lazy, {
    preload: () => (coming ??= load().then((mod) => { ready = mod; }, () => { coming = undefined; })),
    loaded: () => ready !== undefined,
  });
}
