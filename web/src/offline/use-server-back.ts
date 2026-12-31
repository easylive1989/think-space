import { useCallback, useEffect, useRef } from "react";
import { api } from "../api/client";
import { forgetShelf } from "./shelf";

/** how often it looks by itself: a browser can say it is online with the site still out of reach, and the other way round */
export const LOOK_MS = 10_000;

/**
 * Looks whether the server can be reached, now and then and as the network comes back, until it can: `found` hears so,
 * and whether as the owner (not: nothing kept here is left by then).
 */
export function useServerBack(found: (owner: boolean) => void): () => Promise<boolean> {
  const hear = useRef(found);
  hear.current = found;
  const over = useRef(false);
  const look = useCallback(() => api.me().then(async (m) => {
    over.current = true;
    if (!m.owner) await forgetShelf();
    hear.current(m.owner);
    return true;
  }, () => false), []);
  useEffect(() => {
    const now = () => { if (!document.hidden && !over.current) void look(); };
    const timer = window.setInterval(now, LOOK_MS);
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", now);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", now);
    };
  }, [look]);
  return look;
}
