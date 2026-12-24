import type { SaveQueueState } from "../canvas/save-queue";
import { t } from "../i18n";

/**
 * The trial has no sync light: what the canvas says itself when a change is not kept in this browser (the trial
 * full, its data cleared in another tab, a save that failed for a moment); nothing while all is kept.
 */
export function trialSaveNote(state: SaveQueueState): string | null {
  switch (state.status) {
    case "blocked": return state.gone ? t("trial.boardGoneTrial") : state.message;
    case "error": return t("trial.retryIn", { n: Math.ceil(state.retryInMs / 1000) });
    case "saved": return state.warning ?? null;
    default: return null;
  }
}
