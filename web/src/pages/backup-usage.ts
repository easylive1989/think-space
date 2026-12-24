import type { BackupView } from "@think/shared";
import { t } from "../i18n";

/** how much of R2 the backup takes, as the sync page draws it (the bar under Cloudflare 備份) */
export type UsageLook =
  | { measured: false; error: string | null }
  | {
    measured: true;
    tone: "ok" | "warn" | "over";
    /** null on an account other than Paul's (多帳號): its own usage alone, no free-storage bar */
    percent: number | null;
    used: string;
    limit: string | null;
    /** each part's share of the bar, in % of its width */
    parts: { key: "db" | "snapshots" | "files" | "accounts"; label: string; size: string; width: number }[];
    at: number;
    note: string | null;
    error: string | null;
  };

const KB = 1024, MB = KB * 1024, GB = MB * 1024;
/** past this share of the free storage the bar turns yellow */
const WARN_AT = 0.8;
const PRICE = t("pages.r2Price");

/** bytes in the largest unit that keeps them readable: 900 B, 12 KB, 317 MB, 1.23 GB */
export function sizeText(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  if (bytes < GB) return `${Math.round(bytes / MB)} MB`;
  return `${Number((bytes / GB).toFixed(2))} GB`;
}

const PARTS = [["db", t("pages.partDb")], ["snapshots", t("pages.partSnapshots")], ["files", t("pages.partFiles")], ["accounts", t("pages.partAccounts")]] as const;

export function describeUsage(view: BackupView): UsageLook | null {
  if (!view.enabled) return null;
  const usage = view.usage;
  if (!usage) return { measured: false, error: view.usageError };
  const sizeOf = (key: (typeof PARTS)[number][0]) => (usage[key] ?? 0) + (key === "files" ? usage.other : 0);
  // the other accounts' part is there once there are other accounts
  const shown = PARTS.filter(([key]) => key !== "accounts" || sizeOf(key) > 0);
  const used = usage.total >= GB ? `${(usage.total / GB).toFixed(1)} GB` : sizeText(usage.total);
  const limit = view.usageLimit;
  if (limit === null) {
    return {
      measured: true, tone: "ok", percent: null, used, limit: null, at: usage.at, note: null, error: view.usageError,
      parts: shown.map(([key, label]) => ({ key, label, size: sizeText(sizeOf(key)), width: 0 })),
    };
  }
  const share = usage.total / limit;
  const tone = share > 1 ? "over" : share >= WARN_AT ? "warn" : "ok";
  // the bar is the free storage; past it the whole bar is what is used
  const scale = Math.max(limit, usage.total);
  const parts = shown.map(([key, label]) => ({ key, label, size: sizeText(sizeOf(key)), width: (sizeOf(key) / scale) * 100 }));
  const note = tone === "over"
    ? t("pages.overFree", { over: Number(((usage.total - limit) / GB).toFixed(1)), price: PRICE })
    : tone === "warn" ? t("pages.nearFree", { limit: sizeText(limit), price: PRICE }) : null;
  return {
    measured: true, tone, percent: Math.round(share * 100), used, limit: sizeText(limit), parts, at: usage.at, note, error: view.usageError,
  };
}
