import { useEffect, useState } from "react";
import { api } from "../api/client";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";

/** what a link that came back to 帳號頁 (?google=) says */
const RESULTS: Record<string, { text: string; error?: boolean }> = {
  linked: { text: t("pages.googleLinked") },
  in_use: { text: t("pages.googleTaken"), error: true },
  failed: { text: t("pages.googleFailed"), error: true },
};

/**
 * 帳號頁's Google 登入 (多帳號 Task 2): the Google account the owner signs in with. Paul links his once (signed in with
 * the password, which stays as the way in when Google is not); the others were made with theirs and cannot unlink it.
 */
export function GoogleLink() {
  const [view, setView] = useState<{ linked: boolean; email: string | null; canUnlink: boolean } | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(() => {
    const result = new URLSearchParams(window.location.search).get("google");
    return result ? RESULTS[result] ?? RESULTS.failed! : null;
  });
  const [busy, setBusy] = useState(false);

  const load = () => api.authOptions()
    .then((o) => (o.google ? api.googleAccount().then(setView) : setView(null)))
    .catch(() => setView(null));
  useEffect(() => {
    void load();
    // the result is said once; a reload does not say it again
    if (new URLSearchParams(window.location.search).has("google")) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  if (!view) return null;
  const link = async () => {
    setBusy(true);
    try {
      window.location.assign((await api.linkGoogle()).url);
    } catch {
      setMessage(RESULTS.failed!);
      setBusy(false);
    }
  };
  const unlink = async () => {
    if (!(await confirmFirst(t("pages.unlinkConfirm", { email: String(view.email) }), t("pages.unlink")))) return;
    setBusy(true);
    try {
      await api.unlinkGoogle();
      setMessage({ text: t("pages.unlinked") });
      await load();
    } catch {
      setMessage({ text: t("pages.unlinkFailed"), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="account-section" aria-labelledby="google-login">
      <h2 id="google-login">{t("pages.googleLogin")}</h2>
      {view.linked ? (
        <div className="account-row">
          <span>{t("pages.googleWith")}{" "}<strong>{view.email}</strong>{" "}{t("pages.googleWithEnd")}</span>
          {view.canUnlink && <button type="button" className="sm" disabled={busy} onClick={() => void unlink()}>{t("pages.unlink")}</button>}
        </div>
      ) : (
        <>
          <p className="muted account-hint">{t("pages.linkNote")}</p>
          <div className="account-actions"><button type="button" disabled={busy} onClick={() => void link()}>{t("pages.linkGoogle")}</button></div>
        </>
      )}
      {message && <p className={message.error ? "error" : "muted account-hint"} role="status">{message.text}</p>}
    </section>
  );
}
