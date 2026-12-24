import { useEffect, useState } from "react";
import { api, type ReviewSettings } from "../api/client";
import { t } from "../i18n";

/** reviews made at this hour or later are of that same day (server domain/daily-review.ts REVIEW_NOON) */
const NOON = 12;
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const clock = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** what the chosen hour means: the day before, or that same day up to the hour */
export function reviewNote(s: Pick<ReviewSettings, "enabled" | "hour">): string {
  if (!s.enabled) return t("pages.reviewOffNote");
  return s.hour >= NOON ? t("pages.reviewEveningNote", { time: clock(s.hour) }) : t("pages.reviewMorningNote", { time: clock(s.hour) });
}

/**
 * 每日回顧's settings (2026-12-12): on or off, and the whole hour (Taipei) it is made at; kept on the server, the same
 * on every device. Saved as soon as it is changed
 */
export function ReviewSettingsSection() {
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api.reviewSettings().then((s) => { if (live) setSettings(s); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const change = (next: ReviewSettings) => {
    const before = settings;
    setSettings(next);
    setFailed(false);
    api.saveReviewSettings(next).then(setSettings, () => { setSettings(before); setFailed(true); });
  };
  return (
    <section className="settings-section" aria-label={t("pages.reviewHead")}>
      <h2>{t("pages.reviewHead")}</h2>
      <label className="settings-row">
        <div>
          <div className="settings-label">{t("pages.reviewOn")}</div>
          <div className="settings-note muted">{t("pages.reviewOnNote")}</div>
        </div>
        <input type="checkbox" checked={settings?.enabled ?? false} disabled={!settings}
          onChange={(e) => settings && change({ ...settings, enabled: e.target.checked })} />
      </label>
      <div className="settings-row">
        <div>
          <div className="settings-label" id="review-hour">{t("pages.reviewHour")}</div>
          <div className="settings-note muted">{settings ? reviewNote(settings) : ""}</div>
        </div>
        <select aria-labelledby="review-hour" value={settings?.hour ?? 5} disabled={!settings?.enabled}
          onChange={(e) => settings && change({ ...settings, hour: Number(e.target.value) })}>
          {HOURS.map((h) => <option key={h} value={h}>{clock(h)}</option>)}
        </select>
      </div>
      <label className="settings-row">
        <div>
          <div className="settings-label">{t("pages.reviewInvite")}</div>
          <div className="settings-note muted">{t("pages.reviewInviteNote")}</div>
        </div>
        <input type="checkbox" checked={(settings?.enabled && settings.invite) ?? false} disabled={!settings?.enabled}
          onChange={(e) => settings && change({ ...settings, invite: e.target.checked })} />
      </label>
      {failed && <p className="error" role="alert">{t("pages.reviewFailed")}</p>}
    </section>
  );
}
