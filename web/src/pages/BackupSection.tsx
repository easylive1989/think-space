import { useEffect, useState } from "react";
import type { BackupView } from "@think/shared";
import { api, ApiError } from "../api/client";
import { backupProblemText, describeSyncLight } from "../shell/sync-light";
import { refreshSyncState, useSyncState, watchSyncState } from "../shell/sync-state";
import { timeAgo } from "../ui/TimeAgo";
import { describeUsage, sizeText } from "./backup-usage";
import { Link } from "wouter";
import { Loading } from "../ui/Loading";
import { ExportSection } from "./ExportSection";
import { SiteOnlyPart } from "../trial/TrialPages";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";

const when = (at: number | null) => (at === null ? t("pages.neverDone") : formatTime(at, { dateStyle: "short", timeStyle: "short" }));

/**
 * 設定 › 同步與備份 (once its own page, /sync), what the settings gear's dot is about: how the backup to R2 is doing
 * a backup made now, and 匯出資料 (the whole account as a zip). The state is the light's (sync-state), read while it is open.
 */
export function BackupSection() {
  // the trial keeps nothing anywhere but the browser: 匯出 and the trash's size are all it has here (2026-12-19)
  if (__TRIAL__) return <TrialBackup />;
  return <SiteBackup />;
}

function TrialBackup() {
  return (
    <>
      {/* as the site's, its backup to R2 a note: the trial has no server (2026-12-19) */}
      <section className="settings-section" aria-label={t("sync.cloudflare")}>
        <h2>{t("sync.cloudflare")}</h2>
        <SiteOnlyPart note={t("sync.cloudflare")} />
        <TrashLine />
      </section>
      <ExportSection />
    </>
  );
}

function SiteBackup() {
  const state = useSyncState();
  useEffect(() => watchSyncState(), []);
  const light = describeSyncLight(state);
  // the Cloudflare part is drawn in full below; the light's other parts (an open canvas, the server) as they are
  const others = light.sections.filter((s) => s.title !== t("sync.cloudflare"));

  return (
    <>
      <p className={`sync-summary ${light.tone}`} data-tone={light.tone} role="status" aria-label={t("pages.currentState")}>
        <span className="sync-dot" aria-hidden="true" />{light.label}
      </p>

      <section className="settings-section" aria-label={t("sync.cloudflare")}>
        <h2>{t("sync.cloudflare")}</h2>
        {state.backup ? <Backup view={state.backup} /> : (state.reachable ? <Loading size="sm" /> : <p className="muted">{t("pages.backupLoadFailed")}</p>)}
        <TrashLine />
        <HistoryLine />
      </section>

      {others.filter((s) => s.title !== t("sync.server") || state.backup).map((s) => (
        <section key={s.title} className="settings-section" aria-label={s.title}>
          <h2>{s.title}</h2>
          <ul className="sync-rows">
            {s.rows.map((r, i) => <li key={i} className={r.tone}>{r.text}</li>)}
          </ul>
        </section>
      ))}

      <ExportSection />
    </>
  );
}

function Backup({ view }: { view: BackupView }) {
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  const backupNow = async () => {
    setRunning(true);
    setMessage(null);
    try {
      const after = await api.backupNow();
      setMessage(after.snapshotError
        ? { error: true, text: t("pages.backupFailed", { why: after.snapshotError }) }
        : { error: false, text: after.filesPending === 0 ? t("pages.backedUp") : t("pages.backedUpPending", { n: after.filesPending }) });
    } catch (err) {
      setMessage({ error: true, text: err instanceof ApiError && err.code === "backup_busy" ? t("pages.backupBusy") : t("pages.backupFailedRetry") });
    } finally {
      setRunning(false);
      await refreshSyncState();
    }
  };

  if (!view.enabled) {
    return (
      <>
        {view.usageLimit === null ? (
          // 多帳號: another account's owner cannot set up R2; whoever hosts the site can
          <p className="muted">{t("pages.noBackupInvited")}</p>
        ) : (
          <p className="muted">{t("pages.noBackupServer")}</p>
        )}
        <div className="sync-actions"><button type="button" disabled>{t("pages.backupNow")}</button></div>
      </>
    );
  }

  return (
    <div role="group" aria-label={t("pages.backups")}>
      {view.problems.length > 0 && (
        <div className="settings-message error" role="alert" aria-label={t("pages.backupTrouble")}>
          {view.problems.map((p) => <p key={p}>{backupProblemText(p, view)}</p>)}
        </div>
      )}
      <Usage view={view} />
      <div className="settings-row">
        <div>
          <div className="settings-label">{t("pages.continuous")}</div>
          <div className="settings-note muted">{t("pages.continuousNote")}</div>
        </div>
        <span>{t("pages.on")}</span>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-label">{t("pages.daily")}</div>
          <div className="settings-note muted">{t("pages.dailyNote")}</div>
        </div>
        <span aria-label={t("pages.dailyAt")}>{when(view.snapshotAt)}</span>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-label">{t("pages.verify")}</div>
          <div className="settings-note muted">{t("pages.verifyNote")}</div>
        </div>
        <span>{when(view.verifiedAt)}</span>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-label">{t("pages.files")}</div>
          <div className="settings-note muted">{t("pages.filesNote")}</div>
        </div>
        <span>{view.filesPending === 0 ? t("pages.filesAll") : t("pages.filesPendingN", { n: view.filesPending })}</span>
      </div>
      <div className="sync-actions">
        <button type="button" className="primary" disabled={running} onClick={() => void backupNow()}>{running ? t("pages.backingUp") : t("pages.backupNow")}</button>
        <span className="muted">{t("pages.backupNowNote")}</span>
      </div>
      {message && <p className={`settings-message ${message.error ? "error" : ""}`} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  );
}

/** about how much the trash holds (read once: it is counted on the server, so not with the light's every 30 seconds) */
function TrashLine() {
  const [bytes, setBytes] = useState<number | null>(null);
  useEffect(() => { api.trashSize().then((s) => setBytes(s.bytes), () => {}); }, []);
  if (bytes === null) return null;
  return (
    <div className="settings-row trash-line" role="group" aria-label={t("trash.backupLabel")}>
      <div>
        <div className="settings-label">{t("trash.backupLabel")}</div>
        <div className="settings-note muted">{t("trash.backupLine", { size: sizeText(bytes) })}</div>
      </div>
      <Link href="/settings/trash" className="button-link sm">{t("trash.backupLink")}</Link>
    </div>
  );
}

/** about how much 文章的版本歷史 takes (read once, like the trash's) */
function HistoryLine() {
  const [bytes, setBytes] = useState<number | null>(null);
  useEffect(() => { api.articleHistorySize().then((s) => setBytes(s.bytes), () => {}); }, []);
  if (bytes === null) return null;
  return (
    <div className="settings-row history-line" role="group" aria-label={t("history.backupLabel")}>
      <div>
        <div className="settings-label">{t("history.backupLabel")}</div>
        <div className="settings-note muted">{t("history.backupLine", { size: sizeText(bytes) })}</div>
      </div>
    </div>
  );
}

/** how much of R2's free storage the bucket takes, measured by the server once an hour and after 立即備份 */
function Usage({ view }: { view: BackupView }) {
  const look = describeUsage(view);
  if (!look) return null;
  if (!look.measured) {
    return (
      <div className="r2-usage" role="group" aria-label={t("pages.r2Usage")}>
        <div className="r2-usage-head">
          <div className="settings-label">{t("pages.r2Usage")}</div>
          <span className="muted">{t("pages.measuring")}</span>
        </div>
        {look.error && <p className="r2-usage-note error" role="alert">{t("pages.usageFailed", { error: look.error })}</p>}
      </div>
    );
  }
  return (
    <div className={`r2-usage ${look.tone}`} role="group" aria-label={t("pages.r2Usage")} data-tone={look.tone}>
      <div className="r2-usage-head">
        <div className="settings-label">{t("pages.r2Usage")}</div>
        {look.limit === null || look.percent === null ? (
          // 多帳號: another account's own part of the bucket; the free storage is Paul's to watch
          <span className="r2-usage-num"><b>{look.used}</b> <span className="muted">{t("pages.thisAccount")}</span></span>
        ) : (
          <span className="r2-usage-num">
            <b>{look.used}</b> <span className="muted">{t("pages.freeLimit", { limit: look.limit })}</span> · <span className="r2-usage-pct">{look.percent}%</span>
          </span>
        )}
      </div>
      {look.percent !== null && (
        <div className="r2-bar" role="progressbar" aria-label={t("pages.r2Usage")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={look.percent}
          aria-valuetext={t("pages.usedPercent", { used: look.used, percent: look.percent })}>
          {look.parts.map((p) => <span key={p.key} className={p.key} style={{ width: `${p.width}%` }} />)}
        </div>
      )}
      <ul className="r2-legend">
        {look.parts.map((p) => <li key={p.key}><i className={p.key} aria-hidden="true" />{p.label} <b>{p.size}</b></li>)}
        <li className="r2-legend-at">{look.error ? t("pages.lastMeasured", { when: timeAgo(look.at) }) : t("pages.measuredAt", { when: timeAgo(look.at) })}</li>
      </ul>
      {look.note && <p className="r2-usage-note">{look.note}</p>}
      {look.error && <p className="r2-usage-note error" role="alert">{t("pages.usageFailed", { error: look.error })}</p>}
    </div>
  );
}
