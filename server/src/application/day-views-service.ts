import { shiftDay, taipeiDayOf } from "@think/shared";
import { VIEWS_KEPT_DAYS, type ReviewSettings, type ViewKind } from "../domain/day-activity";
import type { DayActivityStore } from "../domain/repositories";
import type { UnitOfWork } from "./unit-of-work";

/** what the owner opened on which day, for 和 AI 一起回顧 to go over */
export interface DayViewsService {
  /** whether opening the site asks to go over a day; while it does not, nothing opened is remembered */
  settings(): ReviewSettings;
  saveSettings(settings: ReviewSettings): ReviewSettings;
  /** the owner opened it now (once a day counts; nothing while the asking is off). false: no such article, e-book or space */
  record(kind: ViewKind, id: string): boolean;
  /** what was opened more than VIEWS_KEPT_DAYS ago is forgotten; the scheduled task */
  forgetOld(): void;
}

export function createDayViewsService(deps: { uow: UnitOfWork; store: DayActivityStore; now: () => number }): DayViewsService {
  const { store } = deps;
  return {
    settings: () => store.settings(),

    saveSettings(settings) {
      deps.uow.run(() => store.saveSettings(settings));
      return store.settings();
    },

    record(kind, id) {
      if (!store.settings().invite) return true;
      const now = deps.now();
      return deps.uow.run(() => store.record({ day: taipeiDayOf(now), kind, id, at: now }));
    },

    forgetOld() {
      deps.uow.run(() => store.forgetBefore(shiftDay(taipeiDayOf(deps.now()), -VIEWS_KEPT_DAYS)));
    },
  };
}
