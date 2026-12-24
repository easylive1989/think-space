import { sameSharedContent, type ElementRecord } from "@think/shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { fromRecord, toInput } from "./element-mapping";

/**
 * What to do with this space's shared cards as the server has them now (records), after another space rewrote some:
 * - a card this tab already has at that server version or newer is left alone (its own save may answer before the
 *   fetch does);
 * - a card busy here (being edited, or with changes not saved yet) is left alone too, and `waiting` names it, so it is
 *   fetched again later (if it is saved first, that save is refused as a conflict instead of overwriting); a card
 *   stuck here (changes the server refused, or a conflict) is not waited for: only a reload brings it back;
 * - any other card gets the new text and look, keeping its place, at a new version (`changed`) that is never below
 *   the server's drawing version, and `adopt` tells the save queue the server has it, so later edits here are based
 *   on that version.
 */
export function remoteCardUpdate(
  scene: readonly ExcalidrawElement[], records: readonly ElementRecord[],
  here: {
    busy: (id: string) => boolean; stuck?: (id: string) => boolean; knownVersion: (id: string) => number | undefined;
  },
): {
  elements: ExcalidrawElement[]; changed: ExcalidrawElement[];
  adopt: { el: ExcalidrawElement; serverVersion: number }[]; waiting: string[];
} {
  const byId = new Map(records.map((r) => [r.id, r]));
  const changed: ExcalidrawElement[] = [];
  const adopt: { el: ExcalidrawElement; serverVersion: number }[] = [];
  const waiting: string[] = [];
  const elements = scene.map((el) => {
    const rec = byId.get(el.id);
    if (!rec || el.isDeleted || rec.version <= (here.knownVersion(el.id) ?? 0)) return el;
    if (here.busy(el.id)) {
      if (!here.stuck?.(el.id)) waiting.push(el.id);
      return el;
    }
    if (sameSharedContent(toInput(el), rec)) {
      adopt.push({ el, serverVersion: rec.version });
      return el;
    }
    const remote = fromRecord(rec);
    const next = {
      ...el, customData: remote.customData, backgroundColor: remote.backgroundColor, link: remote.link,
      version: Math.max(el.version + 1, remote.version), versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now(),
    } as ExcalidrawElement;
    changed.push(next);
    adopt.push({ el: next, serverVersion: rec.version });
    return next;
  });
  return { elements, changed, adopt, waiting };
}
