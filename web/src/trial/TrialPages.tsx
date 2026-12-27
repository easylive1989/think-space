import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Brand } from "../pages/SiteHeader";
import { LANDING_URL } from "./mode";
import { startOver } from "./reset";
import { t } from "../i18n";
import { FEATURES, listeners, type SiteFeature } from "./site-only";
import { confirmFirst } from "../ui/confirm";
import { useLeaving } from "../ui/leaving";

/** what the trial says on a page it cannot use (docs/superpowers/specs/2026-11-19-trial-design.md, 第 2 節) */
function TrialCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="center-page trial-page">
      <div className="center-card">
        <Brand />
        <h1>{title}</h1>
        {children}
        <p className="muted trial-page-foot"><a href={LANDING_URL}>{t("trial.about")}</a></p>
      </div>
    </main>
  );
}

/** no Service Worker here (an app's own browser, a private window): nothing could be kept */
export function TrialUnsupported() {
  return (
    <TrialCard title={t("trial.cantUse")}>
      <p className="muted">{t("trial.cantUseNote")}</p>
    </TrialCard>
  );
}

/** the page asked, and something other than the trial answered: never draw it as somebody else's site */
export function TrialNotStarted() {
  return (
    <TrialCard title={t("trial.notStarted")}>
      <p className="muted">{t("trial.reloadNote")}</p>
      <p><button type="button" onClick={() => location.reload()}>{t("trial.reload")}</button></p>
    </TrialCard>
  );
}

/** 清空重來, asked first: the visitor's boards and notes go */
function StartOverButton({ label = t("trial.reset") }: { label?: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    if (!(await confirmFirst(t("trial.resetConfirm"), t("trial.reset")))) return;
    setBusy(true);
    setFailed(false);
    try {
      await startOver();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="danger" disabled={busy} onClick={go}>{busy ? t("trial.resetting") : label}</button>
      {failed && <p className="error" role="alert">{t("trial.resetFailed")}</p>}
    </>
  );
}

/** a database this trial cannot bring up to date (a newer trial's, or broken): only starting over is left */
export function TrialDataOld() {
  return (
    <TrialCard title={t("trial.dataOld")}>
      <p className="muted">{t("trial.dataOldNote")}</p>
      <p><StartOverButton /></p>
    </TrialCard>
  );
}

/** what the trial is, above the inbox (the home page) and the boards */
export function TrialBanner() {
  return (
    <aside className="trial-banner" aria-label={t("trial.trialBadge")}>
      <b>{t("trial.trialSite")}</b>
      <span>{t("trial.trialNote")}</span>
      <span className="trial-banner-links">
        <Link href="/settings/trial">{t("trial.reset")}</Link>
        <a href={LANDING_URL}>{t("trial.about")}</a>
      </span>
    </aside>
  );
}

/** 設定's part of the trial: 清空重來 */
export function TrialSettings() {
  return (
    <section className="settings-section" aria-label={t("trial.trialData")}>
      <h2>{t("trial.trialData")}</h2>
      <div className="settings-row">
        <div>
          <div className="settings-label">{t("trial.reset")}</div>
          <div className="settings-note muted">{t("trial.resetNote")}</div>
        </div>
        <StartOverButton />
      </div>
      <p className="settings-note muted">{t("trial.dataNote")}<Link href="/privacy">{t("pages.privacy")}</Link>{t("trial.usesNote")}<Link href="/licenses">{t("pages.licensesTitle")}</Link>{t("ui.period")}</p>
    </section>
  );
}

/** the one dialog, in the trial's shell */
export function SiteOnlyDialog() {
  const [shown, setShown] = useState<{ feature: SiteFeature; opener: HTMLElement | null; n: number } | null>(null);
  useEffect(() => {
    const show = (feature: SiteFeature, opener: HTMLElement | null) => setShown((was) => ({ feature, opener, n: (was?.n ?? 0) + 1 }));
    listeners.add(show);
    return () => { listeners.delete(show); };
  }, []);
  return shown && <SiteOnly key={shown.n} feature={shown.feature} opener={shown.opener} onClose={() => setShown(null)} />;
}

function SiteOnly({ feature, opener, onClose }: { feature: SiteFeature; opener: HTMLElement | null; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!el.open) el.showModal();
    // 知道了, not the link before it, has the focus
    ok.current?.focus();
    return () => { if (el.open) el.close(); if (opener?.isConnected) opener.focus(); };
  }, [opener]);
  const { name, what } = FEATURES[feature];
  return (
    <dialog ref={dialogLeaves} className="modal site-only" aria-labelledby="site-only-title" aria-describedby="site-only-what"
      {...{ closedby: "any" }} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <h2 id="site-only-title">{t("siteOnly.title", { feature: t(name) })}</h2>
      <p id="site-only-what">{t(what)}</p>
      <p className="muted">{t("siteOnly.why")}</p>
      <div className="modal-actions">
        <a className="button-link" href={LANDING_URL}>{t("trial.about")}</a>
        <button ref={ok} type="button" className="primary" onClick={() => dialog.current?.close()}>{t("siteOnly.ok")}</button>
      </div>
    </dialog>
  );
}

/** a settings part only the site has: what it is, in place of its settings */
export function SiteOnlyPart({ note }: { note: string }) {
  return (
    <p className="notice site-only-part">
      {t("siteOnly.part", { what: note })}
      <a className="button-link sm" href={LANDING_URL}>{t("trial.about")}</a>
    </p>
  );
}
