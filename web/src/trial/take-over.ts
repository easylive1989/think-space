/**
 * Before the trial draws anything, its Service Worker must answer the page's /api/*: a page it does not control
 * (the first visit before it is installed, a forced reload) would send them to the static host, which has none.
 * So: register it, wait until it controls this page, reload once if it never does, and else give up (an in-app
 * browser or a private window without Service Workers): the page says so instead of drawing a site that cannot work.
 */
export interface Worker {
  /** there is a navigator.serviceWorker */
  supported: boolean;
  register(): Promise<unknown>;
  /** whether a Service Worker controls this page now */
  controlled(): boolean;
  /** resolves when one starts controlling it */
  controllerChange(): Promise<void>;
}

export interface Page {
  /** sessionStorage, which may throw */
  storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  reload(): void;
}

const RELOADED = "think.trial.reloaded";

/** "ready" when the page is controlled, "reloading" when it reloads to be, "unsupported" when it cannot be */
export async function takeOver(worker: Worker, page: Page, waitMs = 4000): Promise<"ready" | "reloading" | "unsupported"> {
  if (!worker.supported) return "unsupported";
  let storage: ReturnType<Page["storage"]> = null;
  try { storage = page.storage(); } catch { storage = null; }
  try {
    await worker.register();
  } catch {
    return "unsupported";
  }
  if (!worker.controlled()) {
    await Promise.race([worker.controllerChange(), new Promise((done) => setTimeout(done, waitMs))]);
  }
  if (worker.controlled()) {
    try { storage?.removeItem(RELOADED); } catch { /* nothing kept */ }
    return "ready";
  }
  // once: a forced reload (shift) leaves the page uncontrolled though the worker is there; a plain one does not
  let reloaded = true;
  try { reloaded = storage?.getItem(RELOADED) === "1"; } catch { reloaded = true; }
  if (reloaded || !storage) return "unsupported";
  try { storage.setItem(RELOADED, "1"); } catch { return "unsupported"; }
  page.reload();
  return "reloading";
}

/** the browser's own */
export function browserWorker(): Worker {
  const sw = typeof navigator === "undefined" ? undefined : navigator.serviceWorker;
  return {
    supported: !!sw,
    register: () => sw!.register("/sw.js", { scope: "/" }).then(() => sw!.ready),
    controlled: () => !!sw?.controller,
    controllerChange: () => new Promise((done) => sw!.addEventListener("controllerchange", () => done(), { once: true })),
  };
}

export const browserPage: Page = {
  storage: () => sessionStorage,
  reload: () => location.reload(),
};
