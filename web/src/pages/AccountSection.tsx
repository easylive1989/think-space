import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { api } from "../api/client";
import { dropDraft, listDrafts, readDraft } from "../reader/article-draft";
import { deviceStorage } from "../ui/device-storage";
import { sizeText } from "./backup-usage";
import { useAuth } from "../auth/auth";
import { mayLeave } from "../shell/leave-guard";
import { ClaudeConnections } from "./ClaudeConnections";
import { GoogleLink } from "./GoogleLink";
import { ApiTokens } from "./ApiTokens";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";

/** how many of the drafts the question names; the rest are counted */
const DRAFTS_NAMED = 3;

/** what signing out would clear off this device: the edits typed into articles and never saved */
function draftsQuestion(titles: string[], everywhere: boolean): string {
  const named = titles.slice(0, DRAFTS_NAMED).map((title) => t("pages.logoutDraftName", { title: title.trim() || t("pages.logoutDraftUntitled") }));
  const names = named.join(t("pages.logoutDraftJoin"));
  const which = titles.length > DRAFTS_NAMED ? t("pages.logoutDraftsMore", { names, count: titles.length }) : names;
  return t(everywhere ? "pages.logoutAllDrafts" : "pages.logoutDrafts", { count: titles.length, which });
}

/**
 * 設定 › 帳號 (once its own page, /account): 登出 here, or on every device at once (for a session that may have
 * leaked), the disk the site has (when QUOTA_BYTES limits it), and the Google account it signs in with.
 */
export function AccountSection() {
  const { logout, logoutAll } = useAuth();
  const [, navigate] = useLocation();
  const signOut = async (everywhere: boolean) => {
    const drafts = listDrafts(deviceStorage());
    if (drafts.length > 0) {
      if (!(await confirmFirst(draftsQuestion(drafts.map((d) => d.draft.title), everywhere), t("pages.logoutDropDrafts")))) return;
    } else if (everywhere && !(await confirmFirst(t("pages.logoutAllConfirm"), t("pages.logoutAll")))) return;
    if (!(await mayLeave("logout"))) return;
    await (everywhere ? logoutAll() : logout());
    // only once signed out (a sign-out that failed loses nothing), and only what was asked about: words typed in
    // another tab since are kept
    for (const { articleId, draft } of drafts) {
      if (readDraft(deviceStorage(), articleId)?.at === draft.at) dropDraft(deviceStorage(), articleId);
    }
    navigate("/");
  };
  return (
    <>
      <section className="account-section" aria-labelledby="account-signout">
        <h2 id="account-signout">{t("ui.login")}</h2>
        <div className="account-actions">
          <button type="button" onClick={() => void signOut(false)}>{t("pages.logout")}</button>
          <button type="button" onClick={() => void signOut(true)}>{t("pages.logoutAll")}</button>
        </div>
        <p className="muted account-hint">{t("pages.logoutAllNote")}</p>
      </section>
      <GoogleLink />
      <Disk />
    </>
  );
}

/** 設定 › AI 連線與 API token: what else reads and writes this site in the owner's name */
export function ConnectionsSection() {
  return (
    <>
      <ClaudeConnections />
      <ApiTokens />
    </>
  );
}

/** 空間: the site's disk and its quota (QUOTA_BYTES); a site with no quota has no section */
function Disk() {
  const [disk, setDisk] = useState<{ usedBytes: number | null; quotaBytes: number | null } | null>(null);
  useEffect(() => { api.accountDisk().then(setDisk).catch(() => setDisk(null)); }, []);
  if (!disk || disk.quotaBytes === null || disk.usedBytes === null) return null;
  return (
    <section className="account-section" aria-labelledby="account-disk">
      <h2 id="account-disk">{t("pages.disk")}</h2>
      <p>{t("pages.diskUsed", { used: sizeText(disk.usedBytes), quota: sizeText(disk.quotaBytes) })}</p>
      <p className="muted account-hint">{t("pages.diskNote")}</p>
    </section>
  );
}
