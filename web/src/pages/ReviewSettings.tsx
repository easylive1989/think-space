import { useEffect, useState } from "react";
import { api, type ReviewSettings } from "../api/client";
import { t } from "../i18n";

/**
 * 和 AI 一起回顧's one setting: whether opening the site asks to go over a day. Kept on the server, the same on every
 * device; saved as soon as it is changed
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
          <div className="settings-label">{t("pages.reviewInvite")}</div>
          <div className="settings-note muted">{t("pages.reviewInviteNote")}</div>
        </div>
        <input type="checkbox" checked={settings?.invite ?? false} disabled={!settings}
          onChange={(e) => change({ invite: e.target.checked })} />
      </label>
      {failed && <p className="error" role="alert">{t("pages.reviewFailed")}</p>}
    </section>
  );
}
