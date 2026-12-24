import { isDay, shiftDay, taipeiDayOf } from "@think/shared";
import {
  REVIEW_SOURCE, VIEWS_KEPT_DAYS, dayBounds, isEmptyActivity, reviewDayOf, reviewDue, reviewKey, reviewMarkdown, reviewTitle,
  type ReviewSettings, type ViewKind,
} from "../domain/daily-review";
import type { DailyReviewStore } from "../domain/repositories";
import type { UnitOfWork } from "./unit-of-work";

export interface DailyReviewService {
  /** whether reviews are made, and at which hour */
  settings(): ReviewSettings;
  /** invite left out: kept as it was (a page from before it knows nothing of it) */
  saveSettings(settings: Omit<ReviewSettings, "invite"> & { invite?: boolean }): ReviewSettings;
  /** the owner opened it now (once a day counts; nothing while reviews are off). false: no such article, e-book or space */
  record(kind: ViewKind, id: string): boolean;
  /**
   * that day's review, made once: its inbox article (source 每日回顧), or null for a day that had nothing. Made again
   * only while never made; a day not yet over is made as it is so far
   */
  make(day: string): { articleId: string | null; made: boolean };
  /** the review due by the owner's hour (domain reviewDue), when it has not been made; the scheduled task */
  makeDue(): void;
}

export function createDailyReviewService(deps: {
  uow: UnitOfWork;
  store: DailyReviewStore;
  /** puts the review in the inbox (ReadingService.sendToInbox): replaced by its key while it is still there */
  send(input: { title: string; body: string; source: string; key: string }): { id: string };
  now: () => number;
}): DailyReviewService {
  const { store } = deps;
  return {
    settings: () => store.settings(),

    saveSettings(settings) {
      deps.uow.run(() => store.saveSettings({ ...settings, invite: settings.invite ?? store.settings().invite }));
      return store.settings();
    },

    record(kind, id) {
      const now = deps.now();
      const settings = store.settings();
      if (!settings.enabled) return true;
      return deps.uow.run(() => store.record({ day: reviewDayOf(now, settings), kind, id, at: now }));
    },

    make(day) {
      if (!isDay(day)) throw new Error(`not a day: ${day}`);
      const before = store.reviewOf(day);
      if (before) return { articleId: before.articleId, made: false };
      const now = deps.now();
      const activity = store.activity(day, dayBounds(day, store.settings()), now);
      let articleId: string | null = null;
      if (!isEmptyActivity(activity)) {
        articleId = deps.send({ title: reviewTitle(day), body: reviewMarkdown(activity), source: REVIEW_SOURCE, key: reviewKey(day) }).id;
      }
      deps.uow.run(() => {
        store.markMade(day, articleId, now);
        store.forgetBefore(shiftDay(taipeiDayOf(now), -VIEWS_KEPT_DAYS));
      });
      return { articleId, made: true };
    },

    makeDue() {
      const day = reviewDue(deps.now(), (d) => !!store.reviewOf(d), store.settings());
      if (day) this.make(day);
    },
  };
}
