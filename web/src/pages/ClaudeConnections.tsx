import { useEffect, useState } from "react";
import { api, type OAuthConnectionView } from "../api/client";
import { timeAgo } from "../ui/TimeAgo";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";

/**
 * 設定's list of the AI apps (Claude, ChatGPT, a program on this computer) let into Think Space through the connector (each time the owner pressed 允許), and
 * the way to cut one off: its tokens stop working at once.
 */
export function ClaudeConnections() {
  const [list, setList] = useState<OAuthConnectionView[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = () => api.oauthConnections().then((l) => { setList(l); setFailed(false); }).catch(() => setFailed(true));
  useEffect(() => { void load(); }, []);

  const disconnect = async (c: OAuthConnectionView) => {
    if (!(await confirmFirst(t("pages.disconnectConfirm", { name: c.clientName }), t("pages.disconnect")))) return;
    try { await api.disconnectOAuth(c.id); } catch { /* gone already, or the list says otherwise below */ }
    await load();
  };

  return (
    <section className="account-section" aria-labelledby="claude-connections">
      <h2 id="claude-connections">{t("pages.connectedAi")}</h2>
      <p className="muted account-hint">{t("pages.connectBefore")}{" "}<code>{window.location.origin}/mcp</code>{t("pages.connectAfter")}</p>
      {failed ? <p className="error">{t("pages.connectionsFailed")}</p>
        : list === null ? null
        : list.length === 0 ? <p className="muted">{t("pages.noConnections")}</p>
        : (
          <ul className="account-connections">
            {list.map((c) => (
              <li key={c.id}>
                <div>
                  <strong>{c.clientName}</strong>
                  <span className="muted">{t("pages.connectionMeta", { access: c.canWrite ? t("pages.readWrite") : t("pages.readOnlyShort"), created: timeAgo(c.createdAt), used: timeAgo(c.usedAt) })}</span>
                </div>
                <button type="button" className="sm" onClick={() => void disconnect(c)}>{t("pages.disconnect")}</button>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
