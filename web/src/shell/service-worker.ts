/** how long after the page has loaded: the worker's files never compete with the page being opened */
const AFTER_MS = 3000;

/**
 * Has the site's Service Worker (sw/site.js) keep the site's code on this device, so it opens with no network. Only
 * where the build says so (vite-service-worker.ts), and not from a frame: the page around it does.
 */
export function keepShell(page: Window = window): void {
  const address = page.document.querySelector<HTMLMetaElement>('meta[name="think-service-worker"]')?.content;
  const workers = page.navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!address || !workers || page.parent !== page) return;
  // (one that cannot be registered leaves the site as it is without)
  const register = () => page.setTimeout(() => { void workers.register(address).catch(() => {}); }, AFTER_MS);
  if (page.document.readyState === "complete") register();
  else page.addEventListener("load", register, { once: true });
}
