import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { t } from "../i18n";
import { Logo } from "./Logo";

/** how often it looks by itself: a browser can say it is online with the site still out of reach, and the other way round */
export const LOOK_MS = 10_000;

/**
 * The site opened with the server out of reach. The same for whoever looks: it does not know who that is. Once the
 * server answers, the page is loaded again at the address it was opened at.
 */
export function OfflinePage({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const [trying, setTrying] = useState(false);
  const back = useRef(reload);
  back.current = reload;
  const look = useCallback(() => api.me().then(() => back.current(), () => setTrying(false)), []);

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

  return (
    <main className="visitor-landing">
      <Logo size={56} />
      <h1>{t("pages.offline")}</h1>
      <p className="muted">{t("pages.offlineNote")}</p>
      <button type="button" className="primary lg" disabled={trying} onClick={() => { setTrying(true); void look(); }}>
        {trying ? t("pages.offlineTrying") : t("pages.offlineRetry")}
      </button>
    </main>
  );
}
