import { useSyncExternalStore } from "react";
import { t } from "../i18n";
import { formatTime } from "../i18n/format";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONTH = 30 * DAY, YEAR = 365 * DAY;

/** how long ago, in the largest whole unit: 剛剛, 10 分鐘前, 3 小時前, 2 天前, 4 個月前, 1 年前 */
export function timeAgo(at: number, now = Date.now()): string {
  // a time ahead of this clock comes from another machine's: it is just now
  const ago = Math.max(0, now - at);
  if (ago < MINUTE) return t("time.justNow");
  if (ago < HOUR) return t("time.minutesAgo", { n: Math.floor(ago / MINUTE) });
  if (ago < DAY) return t("time.hoursAgo", { n: Math.floor(ago / HOUR) });
  if (ago < MONTH) return t("time.daysAgo", { n: Math.floor(ago / DAY) });
  const months = Math.floor(ago / MONTH);
  if (months < 12) return t("time.monthsAgo", { n: months });
  return t("time.yearsAgo", { n: Math.max(1, Math.floor(ago / YEAR)) });
}

// one clock for every time on the page, ticking while any is shown
const ticks = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function onMinute(tick: () => void) {
  ticks.add(tick);
  timer ??= setInterval(() => { for (const each of ticks) each(); }, MINUTE);
  return () => {
    ticks.delete(tick);
    if (ticks.size === 0) { clearInterval(timer); timer = undefined; }
  };
}
const thisMinute = () => Math.floor(Date.now() / MINUTE);
const EXACT = { dateStyle: "medium", timeStyle: "short" } as const;

/** a time as how long ago (with what follows it, such as 更新), kept up to date; the exact time is its tooltip */
export function TimeAgo({ at, suffix = "" }: { at: number; suffix?: string }) {
  useSyncExternalStore(onMinute, thisMinute);
  return <time dateTime={new Date(at).toISOString()} title={formatTime(at, EXACT)}>{timeAgo(at)}{suffix}</time>;
}
