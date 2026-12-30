import { useEffect, useState, type CSSProperties } from "react";
import { keysForChoice, type ReviewInvite as Invite } from "@think/shared";
import { api } from "../api/client";
import { AskMascot } from "../ai/AskMascot";
import { t } from "../i18n";
import { shortDay } from "./review-day";
import { openReview } from "./ask-launch";
import { CloseIcon } from "./icons";

/**
 * read once as the site opens (whatever page is first): the day to ask about, when this device can begin it (it has the
 * key of AI 生成's provider; the vault is loaded only once there is a day to ask about). null: nothing to ask
 */
let reading: Promise<Invite | null> | null = null;
function readInvite(): Promise<Invite | null> {
  reading ??= (async () => {
    const invite = await api.reviewInvite();
    if (!invite) return null;
    const [{ missingKeys }, settings] = await Promise.all([import("../settings/browser-keys"), api.agentSettings()]);
    return (await missingKeys(keysForChoice(settings))).length ? null : invite;
  })().catch(() => null);
  return reading;
}

/** what the day had, said in a line: 讀了 1 篇文章、畫了 2 條線 */
export function inviteList(counts: Invite["counts"]): string {
  const parts: string[] = [];
  if (counts.articles) parts.push(t("review.countArticles", { n: counts.articles }));
  if (counts.books) parts.push(t("review.countBooks", { n: counts.books }));
  if (counts.spaces) parts.push(t("review.countSpaces", { n: counts.spaces }));
  if (counts.highlights) parts.push(t("review.countHighlights", { n: counts.highlights }));
  if (counts.notes) parts.push(t("review.countNotes", { n: counts.notes }));
  return parts.join(t("ui.listSep"));
}

/**
 * 和 AI 一起回顧 (docs/superpowers/specs/2026-12-23-review-chat-design.md 1): opening the site, the owl asks above
 * itself whether to go over a day not reviewed yet. Asking costs no AI; 開始回顧 opens 問 AI's dialog on that day.
 * 晚點 (and ×) puts it off until the site is opened again (a reload asks again), 今天不用 for good, on every device.
 */
export function ReviewInvite({ className, style, hidden }: { className: string; style: CSSProperties | undefined; hidden: boolean }) {
  const [invite, setInvite] = useState<Invite | null>(null);
  useEffect(() => {
    if (__TRIAL__) return;
    let live = true;
    void readInvite().then((i) => { if (live) setInvite(i); });
    return () => { live = false; };
  }, []);
  if (!invite || hidden) return null;
  const day = shortDay(invite.day);
  const close = () => { reading = Promise.resolve(null); setInvite(null); };
  return (
    <section className={`review-invite${className}`} style={style} role="region" aria-label={t("review.invite")}>
      <div className="review-invite-top">
        <span className="review-invite-mark" aria-hidden="true"><AskMascot /></span>
        <div className="review-invite-words">
          <p className="review-invite-title">{t("review.inviteTitle", { day })}</p>
          <p className="review-invite-meta">{t("review.inviteMeta", { day, list: inviteList(invite.counts) })}</p>
          {!!invite.todos && <p className="review-invite-meta">{t("review.inviteTodos", { n: invite.todos })}</p>}
        </div>
        <button type="button" className="icon-only sm" aria-label={t("ui.close")} title={t("ui.close")} onClick={close}><CloseIcon size={16} /></button>
      </div>
      <div className="review-invite-actions">
        <button type="button" className="sm ghost" onClick={() => { void api.dismissReview(invite.day).catch(() => {}); close(); }}>{t("review.notToday")}</button>
        <button type="button" className="sm" onClick={close}>{t("review.later")}</button>
        <button type="button" className="sm primary" onClick={() => { close(); openReview(invite.day); }}>{t("review.start")}</button>
      </div>
    </section>
  );
}
