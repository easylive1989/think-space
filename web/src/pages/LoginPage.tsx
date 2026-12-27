import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { Brand } from "./SiteHeader";
import { loginNext } from "./login-next";
import { t } from "../i18n";
import { leaveTo } from "../ui/leave-site";

/** what a sign-in that came back here (?error=) says */
const ERRORS: Record<string, string> = {
  not_invited: t("pages.googleNotOwner"),
  google_failed: t("pages.googleLoginFailed"),
  expired: t("pages.loginLinkExpired"),
};

export function LoginPage() {
  const { login } = useAuth();
  const [, navigate] = useLocation();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(() => {
    const code = new URLSearchParams(window.location.search).get("error");
    return code ? ERRORS[code] ?? ERRORS.google_failed! : null;
  });
  const [busy, setBusy] = useState(false);
  // 多帳號: only Paul's account has a password, and Google 登入 is there once it is set up; until the server says, the
  // password form as before
  const [options, setOptions] = useState<{ password: boolean; google: boolean } | null>(null);
  useEffect(() => { api.authOptions().then(setOptions).catch(() => setOptions({ password: true, google: false })); }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(password);
      // back to the page that sent the owner here (the Claude connector's authorization page), else home
      navigate(loginNext(window.location.search));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError(t("pages.wrongPassword"));
      else if (err instanceof ApiError && err.status === 429) setError(t("pages.tooManyTries"));
      else setError(t("pages.loginFailed"));
    } finally {
      setBusy(false);
    }
  }

  // a full page load: the sign-in goes by way of Google (and the login host) and comes back here signed in
  const google = () => leaveTo(`/api/auth/google/start?${new URLSearchParams({ next: loginNext(window.location.search) })}`);

  return (
    <main className="center-page">
      <div className="center-card">
        <Brand />
        <h1>{t("pages.loginTitle")}</h1>
        {options?.google && (
          <button type="button" className="primary google-login" onClick={google}>{t("pages.useGoogle")}</button>
        )}
        {options && !options.password && !options.google && <p className="muted">{t("pages.loginUnavailable")}</p>}
        {options?.password && (
          <form onSubmit={submit} className="stack">
            {options.google && <p className="muted login-or">{t("pages.orPassword")}</p>}
            <label>{t("pages.password")}<input type="password" autoFocus={!options.google} value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <button type="submit" className={options.google ? undefined : "primary"} disabled={busy || !password}>{t("ui.login")}</button>
          </form>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
            {/* the owner of a site with a password, before linking Google (帳號頁) */}
            {error === ERRORS.not_invited && options?.password && t("pages.linkGoogleFirst")}
          </p>
        )}
        <p className="muted center-card-foot"><Link href="/privacy">{t("pages.privacy")}</Link></p>
      </div>
    </main>
  );
}
