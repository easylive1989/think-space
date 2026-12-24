import { useEffect, useState } from "react";
import { Link } from "wouter";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { Brand } from "./SiteHeader";
import { Loading } from "../ui/Loading";
import { appName } from "./oauth-app";
import { t } from "../i18n";
import { leaveTo } from "../ui/leave-site";

/** what is wrong with a request this page will not send back (it may not be from the AI it says at all) */
const PROBLEMS: Record<string, string> = {
  invalid_client: t("pages.authExpired"),
  invalid_redirect_uri: t("pages.authRedirect"),
};
const problemOf = (code: string) => PROBLEMS[code] ?? t("pages.authBad");

/** where an approved code goes back to, in words: Claude's or ChatGPT's apps, or a program on this computer (Claude Code) */
function destinationOf(redirectUri: string): string {
  const url = new URL(redirectUri);
  return url.protocol === "https:" ? url.host : t("pages.localApp", { host: url.host });
}

type State =
  | { at: "loading" }
  | { at: "ask"; clientName: string; redirectUri: string }
  | { at: "problem"; message: string }
  | { at: "leaving" };

/**
 * The connector's authorization page (/oauth/authorize, docs/superpowers/specs/2026-11-13-claude-connector-design.md):
 * Claude or ChatGPT sends the owner's browser here; the owner says whether it may read Think Space, and change it too. Whoever is not logged in is
 * sent to log in first and comes back; that is all this page knows of logging in, so changing how the owner logs in
 * (Google, one day) changes nothing here.
 */
export function AuthorizePage() {
  const { owner, loading } = useAuth();
  const query = window.location.search.replace(/^\?/, "");
  const [state, setState] = useState<State>({ at: "loading" });
  // 也允許修改: reading only unless the owner ticks it
  const [allowWrite, setAllowWrite] = useState(false);
  // before the server has checked the request, only for words: which AI it says it goes back to
  const asked = appName(new URLSearchParams(query).get("redirect_uri")) ?? "AI";

  useEffect(() => {
    if (loading || !owner) return;
    let live = true;
    api.oauthRequest(query)
      .then((r) => { if (live) setState({ at: "ask", ...r }); })
      .catch((err) => { if (live) setState({ at: "problem", message: problemOf(err instanceof ApiError ? err.code : "") }); });
    return () => { live = false; };
  }, [loading, owner, query]);

  const decide = async (decision: "allow" | "deny") => {
    setState({ at: "leaving" });
    try {
      const { redirect } = await api.oauthDecide(Object.fromEntries(new URLSearchParams(query)), decision, decision === "allow" && allowWrite);
      // a script's navigation, not a form's: the site's form-action keeps forms from leaving it
      leaveTo(redirect);
    } catch (err) {
      setState({ at: "problem", message: problemOf(err instanceof ApiError ? err.code : "") });
    }
  };

  if (loading) return <Loading />;
  return (
    <main className="center-page">
      <div className="center-card authorize-card">
        <Brand />
        {!owner ? (
          <>
            <h1>{t("pages.connectTo", { app: asked })}</h1>
            <p>{t("pages.loginToConnect", { app: asked })}</p>
            <Link href={`/login?next=${encodeURIComponent(`/oauth/authorize?${query}`)}`} className="button-link primary">{t("ui.login")}</Link>
          </>
        ) : state.at === "loading" ? <Loading /> : state.at === "problem" ? (
          <>
            <h1>{t("pages.cantConnect")}</h1>
            <p className="error" role="alert">{state.message}</p>
          </>
        ) : state.at === "leaving" ? (
          <p>{t("pages.returning", { app: asked })}</p>
        ) : (() => {
          const who = appName(state.redirectUri) ?? state.clientName;
          return (
          <>
            <h1>{t("pages.allow", { who })}</h1>
            {/* anyone can start connecting their own AI and send the owner this link: allowed, that AI reads all of it */}
            <p className="notice warn">{t("pages.allowOnlyYours", { who })}</p>
            <p>{t("pages.allowRead", { who })}</p>
            <label className="authorize-write">
              <input type="checkbox" checked={allowWrite} onChange={(e) => setAllowWrite(e.target.checked)} />
              <span>{t("pages.allowWrite")}</span>
            </label>
            <p className={allowWrite ? "authorize-scope writes" : "authorize-scope"}>
              {allowWrite ? t("pages.canWrite", { who }) : t("pages.readOnly", { who })}
            </p>
            <p className="muted">{t("pages.sentBack", { where: destinationOf(state.redirectUri) })}</p>
            <div className="authorize-actions">
              <button type="button" className="primary" onClick={() => void decide("allow")}>{t("pages.allowButton")}</button>
              <button type="button" onClick={() => void decide("deny")}>{t("pages.deny")}</button>
            </div>
          </>
          );
        })()}
      </div>
    </main>
  );
}
