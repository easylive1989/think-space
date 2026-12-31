import { Link } from "wouter";
import { Brand } from "./SiteHeader";
import { t } from "../i18n";

/**
 * The privacy policy (多帳號: Google's consent screen needs one to publish the app; the home and login pages
 * link to it). The same for everyone, a page of its own like signing in, asking the server nothing. Keep it true to
 * what the site does: the Google claims kept (domain/google-login.ts, accounts.db), deletes being soft (the
 * repositories' `deleted = 1`, file_backups never deleting from R2), the services content goes to (Cloudflare, R2,
 * the AI providers, Groq (or OpenAI) for transcripts, the Claude and ChatGPT connections, what the browser loads from other sites), there being no admin page
 * (one owner a site, set by OWNER_EMAIL), nothing being public (read-only API tokens read, application/api-token-service.ts), and AI keys living in the browser alone
 * (settings/ai-key-vault.ts; the server holds one only while the job it came with runs).
 */
export function PrivacyPage() {
  return (
    <main className="privacy-page">
      <Brand />
      <h1>{t("privacy.title")}</h1>
      <p className="muted">{t("privacy.updated")}</p>
      <p>{t("privacy.intro")}</p>

      <h2>{t("privacy.googleHead")}</h2>
      <p>{t("privacy.googleScopes")}</p>
      <ul>
        <li>{t("privacy.googleSub")}</li>
        <li>{t("privacy.googleEmail")}</li>
        <li>{t("privacy.googleName")}</li>
      </ul>
      <p>{t("privacy.googleSite")}<strong>{t("privacy.googleCannot")}</strong>{t("privacy.googleCannotRest")}</p>

      <h2>{t("privacy.contentHead")}</h2>
      <ul>
        <li>{t("privacy.contentWhere")}</li>
        <li>{t("privacy.contentPrivate")}</li>
        <li>{t("privacy.contentAdmin")}</li>
        <li>{t("privacy.inboxBefore")}<strong>{t("privacy.inboxStrong")}</strong>{t("privacy.inboxAfter")}</li>
        <li>{t("privacy.reviewChat")}</li>
        <li>{t("privacy.localPrefs")}</li>
        <li>{t("privacy.offline")}</li>
        <li>{t("privacy.keysBefore")}<strong>{t("privacy.keysStrong")}</strong>{t("privacy.keysAfter")}</li>
        <li>{t("privacy.keysSent")}</li>
        <li>{t("privacy.keysOld")}</li>
      </ul>

      <h2>{t("privacy.othersHead")}</h2>
      <ul>
        <li>{t("privacy.cloudflare")}</li>
        <li>{t("privacy.ai")}</li>
        <li>{t("privacy.aiSearch")}</li>
        <li>{t("privacy.aiThreads")}</li>
        <li>{t("privacy.speech")}</li>
        <li>{t("privacy.connector")}</li>
        <li>{t("privacy.fetching")}</li>
        <li>{t("privacy.browserLoads")}</li>
      </ul>

      <h2>{t("privacy.trialHead")}</h2>
      <p>{t("privacy.trialBefore")}<strong>{t("privacy.trialStrong")}</strong>{t("privacy.trialAfter")}</p>
      <ul>
        <li>{t("privacy.trialPages")}</li>
        <li>{t("privacy.trialNoCookie")}</li>
        <li>{t("privacy.trialFeeds")}</li>
        <li>{t("privacy.trialLocal")}</li>
      </ul>

      <h2>{t("privacy.cookieHead")}</h2>
      <p>{t("privacy.cookies")}</p>

      <h2>{t("privacy.notHead")}</h2>
      <ul>
        <li>{t("privacy.notShare")}</li>
        <li>{t("privacy.notMail")}</li>
      </ul>

      <h2>{t("privacy.deleteHead")}</h2>
      <ul>
        <li>{t("privacy.deleteContent")}</li>
        <li>{t("privacy.deleteAccount")}</li>
        <li>{t("privacy.deleteGoogle")}</li>
      </ul>

      <h2>{t("privacy.changesHead")}</h2>
      <p>{t("privacy.changes")}</p>
      <p className="muted">{t("privacy.licensesBefore")}<Link href="/licenses">{t("pages.licensesTitle")}</Link>{t("ui.period")}</p>
    </main>
  );
}
