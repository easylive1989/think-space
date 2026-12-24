import type { CSSProperties } from "react";
import { t } from "../i18n";
import { formatTime } from "../i18n/format";
import type { Finished, YearStats } from "./reading-year";

/** a month of a year in the page's language: short (8月, Aug), or long with its year (2026年8月, August 2026) */
const monthName = (year: number, month: number, long = false) =>
  formatTime(Date.UTC(year, month - 1, 15), long ? { year: "numeric", month: "long", timeZone: "UTC" } : { month: "short", timeZone: "UTC" });

export const finishedLabel = (pick: Finished) =>
  pick.month === undefined ? String(pick.year) : monthName(pick.year, pick.month, true);

/** how the year compares with the one before */
function compared(stats: YearStats): string | null {
  const { previous, sameTime, year } = stats;
  if (previous === null) return null;
  if (sameTime !== null) return sameTime === previous ? t("books.yearLast", { n: previous }) : t("books.yearLastSoFar", { same: sameTime, all: previous });
  const d = stats.total - previous;
  return d > 0 ? t("books.yearMore", { year: year - 1, n: d }) : d < 0 ? t("books.yearFewer", { year: year - 1, n: -d }) : t("books.yearSame", { year: year - 1 });
}

/**
 * The 書庫's year card: how many books were finished in a year, and in each month of it. A month's bar (or 看這 N 本)
 * shows only those books on the shelf; the titles under a bar on a hover are what that shows, so they are a preview
 */
export function YearCard({ stats, years, titles, isThisYear, pick, onYear, onPick }: {
  stats: YearStats; years: number[];
  /** the titles finished each month, January first */
  titles: string[][];
  isThisYear: boolean;
  pick: Finished | null;
  onYear: (year: number) => void;
  onPick: (pick: Finished | null) => void;
}) {
  const { year } = stats;
  const at = years.indexOf(year);
  const max = Math.max(3, ...stats.months);
  const line = [compared(stats), isThisYear && stats.reading > 0 ? t("books.yearReading", { n: stats.reading }) : null].filter(Boolean).join(" · ");
  // the count drawn large, the words around it (本, books) as they are
  const total = t("books.yearTotal", { n: stats.total });
  const cut = Math.max(0, total.indexOf(String(stats.total)));
  const yearPicked = pick !== null && pick.year === year && pick.month === undefined;
  return (
    <section className="year-card" aria-labelledby="year-card-title">
      <div className="year-card-sum">
        <div className="year-card-head">
          <button type="button" className="icon-only sm" aria-label={t("books.yearPrev")} title={t("books.yearPrev")}
            disabled={at <= 0} onClick={() => onYear(years[at - 1]!)}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m12.5 5-5 5 5 5" /></svg>
          </button>
          <h2 id="year-card-title">{t("books.yearFinished", { year })}</h2>
          <button type="button" className="icon-only sm" aria-label={t("books.yearNext")} title={t("books.yearNext")}
            disabled={at >= years.length - 1} onClick={() => onYear(years[at + 1]!)}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m7.5 5 5 5-5 5" /></svg>
          </button>
        </div>
        <p className="year-card-total">{total.slice(0, cut)}<span className="year-card-n">{stats.total}</span>{total.slice(cut + String(stats.total).length)}</p>
        {line && <p className="year-card-compare">{line}</p>}
        {stats.total > 0 && (
          <button type="button" className="sm year-card-show" aria-pressed={yearPicked} onClick={() => onPick(yearPicked ? null : { year })}>
            {t("books.yearShow", { n: stats.total })}
          </button>
        )}
      </div>
      <div className="year-months">
        <div className="year-bars" role="group" aria-label={t("books.yearMonths", { year })}>
          {stats.months.map((n, i) => {
            const month = i + 1;
            const future = stats.future[i]!;
            const picked = pick !== null && pick.year === year && pick.month === month;
            const names = titles[i] ?? [];
            return (
              <button key={month} type="button" className={`year-bar${future ? " future" : n === 0 ? " zero" : ""}`}
                aria-label={t("books.yearMonthBar", { month: monthName(year, month, true), n })}
                aria-pressed={picked} disabled={future || n === 0}
                onClick={() => onPick(picked ? null : { year, month })}>
                {n > 0 && <span className="year-bar-n" aria-hidden="true">{n}</span>}
                <span className="year-bar-fill" style={{ "--bar": n / max } as CSSProperties} />
                {names.length > 0 && (
                  <span className="year-tip" aria-hidden="true">
                    <b>{monthName(year, month, true)} · {t("books.countOf", { n })}</b>
                    {names.slice(0, 6).map((name, k) => <span key={k}>{name}</span>)}
                    {names.length > 6 && <span>{t("books.yearTipMore", { n: names.length - 6 })}</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="year-labels" aria-hidden="true">
          {stats.months.map((_, i) => (
            <span key={i} className={isThisYear && stats.future[i] === false && stats.future[i + 1] !== false ? "now" : undefined}>
              <span className="long">{monthName(year, i + 1)}</span><span className="short">{i + 1}</span>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
