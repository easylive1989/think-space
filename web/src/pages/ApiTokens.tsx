import { useEffect, useState, type FormEvent } from "react";
import type { ApiTokenCreated, ApiTokenRecord } from "@think/shared";
import { api } from "../api/client";
import { timeAgo } from "../ui/TimeAgo";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";

/**
 * 帳號頁's API tokens (多帳號 Task 3): what the think CLI and scripts sign in with. A token is shown once, as it is
 * made; after that only its name, and it can be revoked. One made 只能讀 writes nothing (2026-11-27): what the blog's
 * build reads the owner's articles and books with, now that nothing is public.
 */
export function ApiTokens() {
  const [list, setList] = useState<ApiTokenRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [made, setMade] = useState<ApiTokenCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => api.apiTokens().then((l) => { setList(l); setFailed(false); }).catch(() => setFailed(true));
  useEffect(() => { void load(); }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setMade(await api.createApiToken(name.trim(), readOnly));
      setCopied(false);
      setName("");
      await load();
    } catch {
      setError(t("pages.tokenFailed"));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (token: ApiTokenRecord) => {
    if (!(await confirmFirst(t("pages.revokeTokenConfirm", { name: token.name }), t("pages.revoke")))) return;
    try { await api.revokeApiToken(token.id); } catch { /* gone already, or the list says otherwise below */ }
    if (made?.record.id === token.id) setMade(null);
    await load();
  };
  const copy = async (token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch { /* the token is there to select by hand */ }
  };

  return (
    <section className="account-section" aria-labelledby="api-tokens">
      <h2 id="api-tokens">API token</h2>
      <p className="muted account-hint">{t("pages.cliBefore")}<code>think login --url {window.location.origin} --token-stdin</code>{t("pages.cliAfter")}</p>
      <p className="muted account-hint">{t("pages.tokenReadOnlyHint")}</p>
      <form className="account-token-form" onSubmit={(e) => void create(e)}>
        <input aria-label={t("pages.tokenName")} placeholder={t("pages.tokenNamePlaceholder")} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        <select className="account-token-access" aria-label={t("pages.tokenAccess")} value={readOnly ? "read" : "write"} onChange={(e) => setReadOnly(e.target.value === "read")}>
          <option value="write">{t("pages.readWrite")}</option>
          <option value="read">{t("pages.readOnlyShort")}</option>
        </select>
        <button type="submit" disabled={busy || !name.trim()}>{t("pages.addToken")}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {made && (
        <div className="account-token-new" role="status">
          <p>{t("pages.tokenOnce", { name: made.record.name })}</p>
          <div className="account-row">
            <code className="account-token-value">{made.token}</code>
            <button type="button" className="sm" onClick={() => void copy(made.token)}>{copied ? t("pages.copied") : t("pages.copy")}</button>
          </div>
        </div>
      )}
      {failed ? <p className="error">{t("pages.tokensFailed")}</p>
        : list === null || list.length === 0 ? null
        : (
          <ul className="account-connections">
            {list.map((token) => (
              <li key={token.id}>
                <div>
                  <strong>{token.name}</strong>
                  <span className="muted"> · {token.readOnly ? t("pages.readOnlyShort") : t("pages.readWrite")}{t("pages.tokenMeta", { created: timeAgo(token.createdAt), used: token.usedAt === null ? t("pages.neverUsed") : t("pages.lastUsed", { when: timeAgo(token.usedAt) }) })}</span>
                </div>
                <button type="button" className="sm" onClick={() => void revoke(token)}>{t("pages.revoke")}</button>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
