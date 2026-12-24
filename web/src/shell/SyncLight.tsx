import { useEffect, type MouseEvent } from "react";
import { useLocation } from "wouter";
import { SettingsIcon } from "./icons";
import { mayLeave } from "./leave-guard";
import { describeSyncLight } from "./sync-light";
import { useSyncState, watchSyncState } from "./sync-state";
import { t } from "../i18n";

/**
 * The settings gear, with the owner's one sign of where their changes are (sync-light.ts) as a coloured dot on it
 * (2026-11-18, Paul's ask; it was a cloud of its own until then): at the ribbon's foot (ribbon), in a phone's header
 * (header) or, on a phone's canvas, which has neither, beside its name (canvas). It opens 設定 (SettingsPage), whose
 * 同步與備份 has the details; data-save says the open canvases' worst save state (for tests and the e2e).
 */
export function SyncLight({ placement }: { placement: "ribbon" | "header" | "canvas" }) {
  const state = useSyncState();
  const light = describeSyncLight(state);
  const [path, navigate] = useLocation();
  // the trial keeps nothing on a server: no backup to read, and no light
  useEffect(() => (__TRIAL__ ? undefined : watchSyncState()), []);

  /** through the page's guard, like the ribbon's links (a canvas with changes not saved asks first) */
  const open = (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void mayLeave().then((ok) => { if (ok) navigate("/settings"); });
  };

  const order = ["saved", "pending", "saving", "error", "blocked"];
  const save = state.saves.length === 0 ? undefined
    : state.saves.map((s) => s.status === "saved" && s.warning ? "warning" : s.status)
      .reduce((w, s) => (order.indexOf(s) > order.indexOf(w) ? s : w));
  const here = path === "/settings" || path.startsWith("/settings/");

  return (
    <div className={`sync-light-wrap ${placement}`}>
      <a href="/settings" className={`sync-light ${light.tone}`} data-tone={light.tone} data-save={save}
        aria-label={__TRIAL__ ? t("nav.settings") : t("nav.settingsWithState", { state: light.label })} title={__TRIAL__ ? t("nav.settings") : t("nav.settingsWithStateHint", { state: light.label })}
        aria-current={here ? "page" : undefined} onClick={open}>
        <SettingsIcon size={placement === "ribbon" ? 22 : 20} />
        {!__TRIAL__ && <span className="sync-dot" aria-hidden="true" />}
      </a>
    </div>
  );
}
