import { useEffect, useRef } from "react";

interface Saver { flush(keepalive?: boolean): void }

/** what waits to be sent goes at once as the page goes away, is hidden (a phone), or the reader closes */
export function useFlushOnLeave(saver: Saver, on = true): void {
  useEffect(() => {
    if (!on) return;
    const away = () => saver.flush(true);
    const hidden = () => { if (document.visibilityState === "hidden") saver.flush(true); };
    window.addEventListener("pagehide", away);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", away);
      document.removeEventListener("visibilitychange", hidden);
      saver.flush(true);
    };
  }, [saver, on]);
}

/**
 * Where something is read, kept: a passage opened from a highlight card's mention (`at`) is a look at it, so where it
 * is read stays as it was until the reader moves on from the passage's page (then each place is kept, as always).
 * `keeps(atHighlight)`: whether the place just moved to is one to keep.
 */
export function useReadingPlace(saver: Saver, at: string | null | undefined) {
  useFlushOnLeave(saver);
  const movedOn = useRef(false);
  useEffect(() => { movedOn.current = false; }, [at]);
  return { keeps(atHighlight: boolean | undefined): boolean { return (movedOn.current ||= !atHighlight); } };
}
