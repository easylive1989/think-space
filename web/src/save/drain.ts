import type { ElementQueue } from "./element-queue";

/** queues of boards already left while their saves were still failing; they keep retrying */
const draining = new Set<ElementQueue<never>>();
window.addEventListener("beforeunload", (e) => {
  if ([...draining].some((q) => q.hasUnsaved())) { e.preventDefault(); e.returnValue = ""; }
});
window.addEventListener("pagehide", () => { for (const q of draining) void q.flushNow({ keepalive: true }); });

/** a board left with changes not yet saved: its queue keeps sending them, and is dropped once they are saved */
export function drainInBackground<T>(queue: ElementQueue<T>) {
  const q = queue as unknown as ElementQueue<never>;
  draining.add(q);
  const unsubscribe = queue.subscribe(() => {
    if (queue.hasUnsaved()) return;
    unsubscribe();
    draining.delete(q);
    queue.dispose();
  });
}
