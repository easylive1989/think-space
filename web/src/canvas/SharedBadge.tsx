import { memo, useSyncExternalStore } from "react";
import type { SharedCards } from "./shared-cards";
import { t } from "../i18n";

/** keeps Excalidraw from starting a drag or a selection under the badge */
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/**
 * "共 N 個 space" in a shared card's corner; nothing for a card in this space only. Memoised: Excalidraw renders every
 * card again on each frame of a pan, and the badge's props never change.
 */
export const SharedBadge = memo(function SharedBadge({ id, store, onOpen }: { id: string; store: SharedCards; onOpen(id: string): void }) {
  const others = useSyncExternalStore(store.subscribe, () => store.get(id));
  if (!others) return null;
  const n = others.length + 1;
  return (
    <button type="button" className="shared-badge" aria-label={t("canvas.inBoards", { n })} title={t("canvas.inBoards", { n })}
      onPointerDown={stop} onMouseDown={stop} onDoubleClick={stop} onClick={(e) => { e.stopPropagation(); onOpen(id); }}>
      {t("canvas.inBoardsShort", { n })}
    </button>
  );
});
