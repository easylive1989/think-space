import { useEffect, useState } from "react";
import { t } from "../i18n";
import { IMAGES_MAX, KEEP_DAYS, KEPT_MAX, offlineOn, shelfUse, turnOffline } from "../offline/shelf";
import { sizeText } from "./backup-usage";

/** how long a first visit's worker may take to be ready before this says the browser has none */
const WORKER_MS = 10_000;

/** false once it is known that this browser does not open the site with no network (shell/service-worker.ts) */
function useOpensOffline(): boolean {
  const [opens, setOpens] = useState(() => "serviceWorker" in navigator);
  useEffect(() => {
    if (!opens) return;
    let live = true;
    const timer = setTimeout(() => {
      void navigator.serviceWorker.getRegistration().then((r) => { if (live) setOpens(!!(r?.active || r?.installing || r?.waiting)); }, () => {});
    }, WORKER_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [opens]);
  return opens;
}

/** 設定 › 閱讀 › 離線閱讀: on or off on this device, what it keeps, and clearing it */
export function OfflineSettings() {
  const [on, setOn] = useState(offlineOn);
  const [busy, setBusy] = useState(false);
  const [use, setUse] = useState<{ count: number; held: number; bytes: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [cleared, setCleared] = useState(false);
  const opens = useOpensOffline();
  const read = () => { if (offlineOn()) void shelfUse().then(setUse); };
  useEffect(read, []);
  const turn = async (to: boolean) => {
    setBusy(true);
    setFailed(false);
    setCleared(false);
    setOn(to);
    try {
      await turnOffline(to);
      setCleared(on && to);
    } catch {
      setFailed(true);
    }
    setOn(offlineOn());
    setUse(null);
    read();
    setBusy(false);
  };
  return (
    <section className="settings-section" aria-label={t("offline.setting")}>
      <h2>{t("offline.setting")}</h2>
      <label className="settings-row">
        <div>
          <div className="settings-label">{t("offline.settingLabel")}</div>
          <div className="settings-note muted">{t("offline.settingNote", { max: KEPT_MAX, days: KEEP_DAYS })}</div>
        </div>
        <input type="checkbox" checked={on} disabled={busy || (!opens && !on)} onChange={(e) => void turn(e.target.checked)} />
      </label>
      {!opens && <p className="notice warn" role="status">{t("offline.unsupported")}</p>}
      {failed && <p className="error" role="alert">{t("offline.settingFailed")}</p>}
      {on && use && (
        <div className="settings-row">
          <div className="settings-note muted" role="status">{cleared && use.count === 0 ? t("offline.cleared") : t("offline.used", { n: use.count, held: use.held, size: sizeText(use.bytes) })}</div>
          <button type="button" className="sm" disabled={busy || use.count === 0} onClick={() => void turn(true)}>{t("offline.clear")}</button>
        </div>
      )}
      {on && <p className="settings-note muted">{t("offline.holdNote", { mb: IMAGES_MAX / (1024 * 1024) })}</p>}
    </section>
  );
}
