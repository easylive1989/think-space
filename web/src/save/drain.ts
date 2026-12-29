import type { ElementQueue } from "./element-queue";

/** queues of boards already left while their saves were still failing; they keep retrying */
const draining = new Set<ElementQueue<never>>();
window.addEventListener("beforeunload", (e) => {
  if ([...draining].some((q) => q.hasUnsaved())) { e.preventDefault(); e.returnValue = ""; }
});
window.addEventListener("pagehide", () => { for (const q of draining) void q.flushNow({ keepalive: true }); });

/** a board left with changes not yet saved: its queue keeps sending them, and is dropped once they are saved (or can never be) */
export function drainInBackground<T>(queue: ElementQueue<T>) {
  const q = queue as unknown as ElementQueue<never>;
  draining.add(q);
  const unsubscribe = queue.subscribe(() => {
    const state = queue.state();
    // a board deleted meanwhile takes nothing more: waiting on it would only stop the tab from closing
    if (queue.hasUnsaved() && !(state.status === "blocked" && state.gone)) return;
    unsubscribe();
    draining.delete(q);
    queue.dispose();
  });
}
