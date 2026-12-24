import { useEffect, useState } from "react";
import { TRIAL_BUILD } from "./mode";
import { t } from "../i18n";

/**
 * A new release of the trial: its Service Worker waits until every tab of the old one is closed (so a tab never
 * talks to two), while a new tab may already have the new page. When the page and the worker are not the same
 * release, the page says so; 更新 lets the waiting worker take over (it asks for skip-waiting) and reloads.
 * Saves carry a generation (trial-db.ts), so the old worker, should another tab still use it, never writes over the
 * new one's.
 */
export interface UpdateDeps {
  /** the release its Service Worker is (/api/trial/build) */
  build(): Promise<string>;
  /** the new worker waiting to take over (once it is installed), if there is one */
  waiting(): Promise<{ postMessage(message: unknown): void } | null>;
  /** resolves when a new worker controls the page */
  takeOver(): Promise<void>;
  reload(): void;
}

export async function updateTrial(deps: UpdateDeps, page: string = TRIAL_BUILD, apply = false): Promise<"current" | "outdated" | "updated"> {
  let worker: string;
  try {
    worker = await deps.build();
  } catch {
    return "current";
  }
  if (worker === page) return "current";
  if (!apply) return "outdated";
  const waiting = await deps.waiting();
  if (waiting) {
    const taken = deps.takeOver();
    waiting.postMessage("skip-waiting");
    await taken;
  }
  deps.reload();
  return "updated";
}

interface NewWorker {
  state: string;
  postMessage(message: unknown): void;
  addEventListener(type: "statechange", listener: () => void): void;
}

/** the registration's waiting worker; one still being installed is waited for (up to `ms`) */
export function waitingWorker(
  registration: { waiting: NewWorker | null; installing: NewWorker | null } | undefined, ms = 30_000,
): Promise<NewWorker | null> {
  if (!registration) return Promise.resolve(null);
  if (registration.waiting) return Promise.resolve(registration.waiting);
  const installing = registration.installing;
  if (!installing) return Promise.resolve(null);
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), ms);
    installing.addEventListener("statechange", () => {
      if (installing.state === "installing") return;
      clearTimeout(timer);
      done(installing.state === "installed" ? installing : null);
    });
  });
}

const browserDeps: UpdateDeps = {
  build: async () => {
    const res = await fetch("/api/trial/build", { cache: "no-store" });
    if (!res.ok) throw new Error(`build: ${res.status}`);
    return ((await res.json()) as { build: string }).build;
  },
  waiting: async () => null,
  takeOver: () => new Promise((done) => navigator.serviceWorker.addEventListener("controllerchange", () => done(), { once: true })),
  reload: () => location.reload(),
};

/** the page's notice of a new release (nothing while there is none) */
export function TrialUpdate() {
  const [outdated, setOutdated] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void updateTrial(browserDeps).then((s) => setOutdated(s === "outdated"));
  }, []);
  if (!outdated) return null;
  const update = async () => {
    setBusy(true);
    const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
    await updateTrial({ ...browserDeps, waiting: () => waitingWorker(registration ?? undefined) }, TRIAL_BUILD, true);
  };
  return (
    <div className="trial-update" role="status">{t("trial.newVersion")}<button type="button" className="sm" disabled={busy} onClick={() => void update()}>{busy ? t("trial.updating") : t("trial.update")}</button>
    </div>
  );
}
