import { fitsKind, type ElementRecord } from "@think/shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { fromRecord, sortForScene } from "./element-mapping";

/** what a merge did to the scene: elements added, changed and deleted (the server's writes, shown here) */
export interface RemoteCounts { added: number; changed: number; deleted: number }

/**
 * Elements another writer changed on the server (AI 生成, docs/superpowers/specs/2026-11-25-ai-agent-design.md 4.3):
 * `ids` were written, `records` are those of them still there (one asked for and not among them was deleted). The
 * rules are remote-cards.ts's, for every kind of element:
 * - one this tab already has at that server version or newer is left alone (its own save may answer first);
 * - one busy here (being edited, or with changes not saved yet) is left alone, and `waiting` names it, so it is
 *   fetched again later (saved first, that save is refused as a conflict instead of overwriting); one stuck here
 *   (changes the server refused, or a conflict) is not waited for;
 * - one not here is added; any other is replaced by the server's, at a version never below the server's drawing
 *   version; one the server deleted is deleted here. `adopt` tells the save queue the server has them all.
 */
export function remoteElementUpdate(
  scene: readonly ExcalidrawElement[], ids: readonly string[], records: readonly ElementRecord[],
  here: { busy: (id: string) => boolean; stuck?: (id: string) => boolean; knownVersion: (id: string) => number | undefined },
): {
  elements: ExcalidrawElement[]; touched: ExcalidrawElement[]; added: ExcalidrawElement[];
  adopt: { el: ExcalidrawElement; serverVersion: number }[]; waiting: string[]; counts: RemoteCounts;
} {
  const asked = new Set(ids);
  const byId = new Map(records.filter((r) => asked.has(r.id) && fitsKind(r.kind, r.data)).map((r) => [r.id, r]));
  const adopt: { el: ExcalidrawElement; serverVersion: number }[] = [];
  const touched: ExcalidrawElement[] = [];
  const waiting: string[] = [];
  const counts: RemoteCounts = { added: 0, changed: 0, deleted: 0 };
  const seen = new Set<string>();
  const bumped = (el: ExcalidrawElement, to: number) => Math.max(el.version + 1, to);

  const elements = scene.map((el) => {
    if (!asked.has(el.id)) return el;
    seen.add(el.id);
    const rec = byId.get(el.id);
    // gone on the server, and already gone here
    if (!rec && el.isDeleted) return el;
    if (rec && rec.version <= (here.knownVersion(el.id) ?? 0)) return el;
    if (here.busy(el.id)) {
      if (!here.stuck?.(el.id)) waiting.push(el.id);
      return el;
    }
    if (!rec) {
      const next = { ...el, isDeleted: true, version: el.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } as ExcalidrawElement;
      counts.deleted++;
      adopt.push({ el: next, serverVersion: here.knownVersion(el.id) ?? 0 });
      touched.push(next);
      return next;
    }
    const remote = fromRecord(rec);
    const next = { ...remote, version: bumped(el, remote.version), versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } as ExcalidrawElement;
    if (el.isDeleted) counts.added++;
    else counts.changed++;
    adopt.push({ el: next, serverVersion: rec.version });
    touched.push(next);
    return next;
  });

  const added: ExcalidrawElement[] = [];
  for (const rec of byId.values()) {
    if (seen.has(rec.id)) continue;
    const el = fromRecord(rec);
    added.push(el);
    adopt.push({ el, serverVersion: rec.version });
    touched.push(el);
    counts.added++;
  }
  // in z-order by their fractional index, as the scene was loaded (Excalidraw would renumber elements out of order)
  return { elements: added.length ? sortForScene([...elements, ...added]) : elements, touched, added, adopt, waiting, counts };
}
