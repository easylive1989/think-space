import { useCallback, useEffect, useRef } from "react";
import { api } from "../api/client";

/** how often it looks by itself: a browser can say it is online with the site still out of reach, and the other way round */
export const LOOK_MS = 10_000;

/** Looks whether the server can be reached, now and then and as the network comes back; `found` hears it can, and whether as the owner */
export function useServerBack(found: (owner: boolean) => void): () => Promise<boolean> {
  const hear = useRef(found);
  hear.current = found;
  const look = useCallback(() => api.me().then((m) => { hear.current(m.owner); return true; }, () => false), []);
  useEffect(() => {
    const now = () => { if (!document.hidden) void look(); };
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
