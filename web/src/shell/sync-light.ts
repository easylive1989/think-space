import type { BackupProblem, BackupView } from "@think/shared";
import type { SaveQueueState } from "../canvas/save-queue";
import { t } from "../i18n";
import { formatTime } from "../i18n/format";

/** ok: green; busy: grey (saving, or not read yet); warn: yellow; error: red */
type LightTone = "ok" | "busy" | "warn" | "error";
interface LightRow { text: string; tone: LightTone }
interface LightSection { title: string; rows: LightRow[] }
export interface SyncLight {
  tone: LightTone;
  /** one line for the light's label: the worst thing there is, or that all is well */
  label: string;
  sections: LightSection[];
}

const RANK: Record<LightTone, number> = { ok: 0, busy: 1, warn: 2, error: 3 };
const worst = (rows: LightRow[]): LightRow | undefined =>
  rows.reduce<LightRow | undefined>((w, r) => (!w || RANK[r.tone] > RANK[w.tone] ? r : w), undefined);

const when = (at: number | null) =>
  (at === null ? t("sync.never") : formatTime(at, { dateStyle: "short", timeStyle: "short" }));

export function backupProblemText(problem: BackupProblem, view: BackupView): string {
  switch (problem) {
    case "snapshot_failed": return t("sync.snapshotFailed", { why: view.snapshotError ?? "" });
    case "snapshot_stale": return t("sync.snapshotStale");
    case "verify_failed": return t("sync.verifyFailed", { why: view.verifyError ?? "" });
    case "verify_stale": return t("sync.verifyStale");
    case "files_failing": return t("sync.filesFailing", { n: view.filesFailing, why: view.fileError ?? "" });
  }
}

/** where an open canvas's latest change is: the first row is its state, the second why (when there is a why) */
function saveRows(q: SaveQueueState): LightRow[] {
  switch (q.status) {
    case "error": return [{ text: t("sync.retrying", { n: Math.ceil(q.retryInMs / 1000) }), tone: "error" }, { text: q.message, tone: "ok" }];
    case "blocked": return [{ text: q.message, tone: "error" }];
    case "pending": case "saving": return [{ text: t("sync.saving"), tone: "busy" }];
    case "saved": return [q.warning ? { text: q.warning, tone: "warn" } : { text: t("sync.saved"), tone: "ok" }];
  }
}

function backupRows(view: BackupView): LightRow[] {
  if (!view.enabled) return [{ text: t("sync.noBackup"), tone: "warn" }];
  if (view.problems.length > 0) return view.problems.map((p) => ({ text: backupProblemText(p, view), tone: "error" as const }));
  return [
    { text: t("sync.backingUp"), tone: "ok" },
    { text: t("sync.snapshotAt", { when: when(view.snapshotAt) }), tone: "ok" },
    { text: t("sync.verifiedAt", { when: when(view.verifiedAt) }), tone: "ok" },
    { text: view.filesPending === 0 ? t("sync.filesAll") : t("sync.filesPending", { n: view.filesPending }), tone: "ok" },
  ];
}

/**
 * The navigation's one light: where the open canvases' latest changes are (browser or server), and how the server's
 * copy is doing (the backup to R2). The worst of them sets its colour and label.
 */
export function describeSyncLight(input: {
  saves: readonly SaveQueueState[];
  backup: BackupView | null;
  /** false: the last read of the server's state failed */
  reachable: boolean;
}): SyncLight {
  const sections: LightSection[] = [];
  if (input.saves.length > 0) {
    const each = input.saves.map(saveRows);
    sections.push({ title: t("sync.boards"), rows: each.reduce((w, rows) => (RANK[rows[0]!.tone] > RANK[w[0]!.tone] ? rows : w)) });
  }
  if (input.backup) sections.push({ title: t("sync.cloudflare"), rows: backupRows(input.backup) });
  if (!input.reachable) sections.push({ title: t("sync.server"), rows: [{ text: t("sync.unreachable"), tone: "warn" }] });
  else if (!input.backup) sections.push({ title: t("sync.server"), rows: [{ text: t("sync.reading"), tone: "busy" }] });

  const top = worst(sections.flatMap((s) => s.rows))!;
  if (top.tone === "ok") return { tone: "ok", label: input.saves.length > 0 ? t("sync.allSaved") : t("sync.backedUp"), sections };
  return { tone: top.tone, label: top.text, sections };
}
