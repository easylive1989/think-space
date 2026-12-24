import { useState } from "react";
import { api } from "../api/client";
import { t } from "../i18n";

/** the zip of everything: streamed by the server, saved by the browser as any download (its progress is the browser's) */
export const EXPORT_URL = "/api/export";

/**
 * 設定 › 同步與備份 › 匯出資料 (2026-11-18): everything the account holds as one zip of files other tools open, for
 * leaving Think Space or keeping a copy of one's own. docs/superpowers/specs/2026-11-18-data-export-design.md
 */
export function ExportSection() {
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [starting, setStarting] = useState(false);

  const start = async () => {
    setStarting(true);
    setMessage(null);
    try {
      // a second export while one runs would download an error instead of a zip
      if ((await api.exportStatus()).busy) {
        setMessage({ error: true, text: t("pages.exportBusy") });
        return;
      }
      const link = document.createElement("a");
      let made: string | undefined;
      if (__TRIAL__) {
        // the trial's Service Worker packs it, and a download the browser starts never reaches the worker: the page
        // asks for it, then saves what it got
        const res = await fetch(EXPORT_URL);
        if (!res.ok) throw new Error(`export: ${res.status}`);
        made = URL.createObjectURL(await res.blob());
        link.href = made;
        link.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "think-space.zip";
      } else {
        link.href = EXPORT_URL;
        link.download = "";
      }
      document.body.append(link);
      link.click();
      link.remove();
      if (made) { const url = made; setTimeout(() => URL.revokeObjectURL(url), 60_000); }
      setMessage({ error: false, text: t("pages.exportStarted") });
    } catch {
      setMessage({ error: true, text: t("pages.exportFailed") });
    } finally {
      setStarting(false);
    }
  };

  return (
    <section className="settings-section" aria-label={t("pages.export")}>
      <h2>{t("pages.export")}</h2>
      <p className="muted">{t("pages.exportNote")}</p>
      <div className="sync-actions">
        <button type="button" className="primary" disabled={starting} onClick={() => void start()}>{t("pages.exportAll")}</button>
      </div>
      {message && <p className={`settings-message ${message.error ? "error" : ""}`} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </section>
  );
}
