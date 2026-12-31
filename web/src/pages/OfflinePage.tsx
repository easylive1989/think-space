import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { offlineOn } from "../offline/shelf";
import { useServerBack } from "../offline/use-server-back";
import { Logo } from "./Logo";

/**
 * The site opened with the server out of reach. Where the owner had this device keep articles (離線閱讀), those; else
 * the same for whoever looks: it does not know who that is. Once the server answers, the page is loaded again at the
 * address it was opened at (an article being read stays until its button is pressed).
 */
export function OfflinePage({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const [trying, setTrying] = useState(false);
  const [back, setBack] = useState(false);
  const reading = useRef(false);
  // null: its code is on its way (kept with the site's: vite-service-worker.ts)
  const [Articles, setArticles] = useState<typeof import("../offline/OfflineReading").default | null | undefined>(() => (offlineOn() ? null : undefined));
  useEffect(() => {
    if (offlineOn()) import("../offline/OfflineReading").then((m) => setArticles(() => m.default), () => setArticles(undefined));
  }, []);
  const look = useServerBack((owner) => {
    // signed out meanwhile: nothing of the owner's stays on the screen
    if (reading.current && owner) setBack(true);
    else reload();
  });
  const again = () => { setTrying(true); void look().then((found) => { if (!found) setTrying(false); }); };
  const onReading = (on: boolean) => {
    reading.current = on;
    if (!on && back) reload();
  };

  if (Articles === null) return null;
  if (Articles) return <Articles trying={trying} onTry={again} latest={back ? reload : undefined} onReading={onReading} />;
  return (
    <main className="visitor-landing">
      <Logo size={56} />
      <h1>{t("pages.offline")}</h1>
      <p className="muted">{t("pages.offlineNote")}</p>
      <button type="button" className="primary lg" disabled={trying} onClick={again}>
        {trying ? t("pages.offlineTrying") : t("pages.offlineRetry")}
      </button>
    </main>
  );
}
