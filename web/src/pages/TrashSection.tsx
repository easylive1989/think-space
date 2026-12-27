import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { trashDaysLeft, type TrashItem, type TrashView } from "@think/shared";
import { api } from "../api/client";
import { Menu } from "../ui/Menu";
import { Loading } from "../ui/Loading";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { timeAgo } from "../ui/TimeAgo";
import { DocsIcon, DotsIcon, SpacesIcon, VideoIcon } from "../shell/icons";
import { spaceKindName } from "../i18n/names";
import { sizeText } from "./backup-usage";
import { t } from "../i18n";
import { Segmented } from "../ui/Segmented";
import { leaving } from "../ui/leaving";
import { MakeRoom } from "../ui/MakeRoom";

type Show = "all" | "article" | "space" | "file";
type Asking = { kind: "one"; item: TrashItem } | { kind: "all" };
type Toast = { text: string; open?: string };

/** where a restored item opens */
const trashItemHref = (item: { kind: "article" | "space"; id: string }) =>
  item.kind === "article" ? `/read/${item.id}` : `/s/${item.id}`;

/** an image or video nothing uses (docs/superpowers/specs/2026-12-19-unused-images-design.md): never restored */
const isFile = (item: TrashItem) => item.kind === "image" || item.kind === "video";

/** what an item is called where its title would be: an image or video has none */
const itemName = (item: TrashItem) =>
  item.kind === "image" ? t("trash.image", { size: `${item.width ?? 0}×${item.height ?? 0}` })
  : item.kind === "video" ? t("trash.video", { format: (item.format ?? "").toUpperCase() })
  : item.title;

/**
 * 設定 › 垃圾桶 (docs/superpowers/specs/2026-12-03-trash-design.md): the articles and boards deleted in the last 30
 * days, newest first, each with where it was, when it goes, 還原 and 永久刪除…; 清空垃圾桶 for all of them. Both
 * deletes ask first in a modal <dialog>. The images and videos nothing uses are here too (圖片), without 還原.
 */
export function TrashSection() {
  const [view, setView] = useState<TrashView | null>(null);
  const [failed, setFailed] = useState(false);
  const [show, setShow] = useState<Show>("all");
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [, navigate] = useLocation();

  const load = () => api.trash().then((v) => { setView(v); setFailed(false); }, () => setFailed(true));
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.open ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  async function act(task: () => Promise<Toast>) {
    if (busy) return;
    setBusy(true);
    try {
      setToast(await task());
    } catch {
      setToast({ text: t("trash.failed") });
    } finally {
      setBusy(false);
      // what is left and how much it holds now (another tab may have changed it too)
      void load();
    }
  }

  const drop = (id: string) => setView((v) => (v ? { ...v, items: v.items.filter((i) => i.id !== id) } : v));
  const restore = (item: TrashItem) => act(async () => {
    const { item: back } = await api.restoreFromTrash(item.id);
    drop(item.id);
    return { text: t("trash.restored", { title: item.title }), open: trashItemHref(back) };
  });
  const purge = (item: TrashItem) => act(async () => {
    await api.purgeFromTrash(item.id);
    drop(item.id);
    return { text: t("trash.purged", { title: itemName(item) }) };
  });
  const empty = () => act(async () => {
    await api.emptyTrash();
    setView((v) => (v ? { ...v, items: [] } : v));
    return { text: t("trash.emptied") };
  });

  if (!view) return failed ? <p className="notice danger" role="alert">{t("trash.loadFailed")}</p> : <Loading size="sm" />;
  const now = Date.now();
  const shown = view.items.filter((i) => show === "all" || (show === "file" ? isFile(i) : i.kind === show));

  return (
    <>
      <section className="settings-section trash" aria-label={t("pages.catTrash")}>
        <p className="muted trash-size">{t("trash.size", { size: sizeText(view.bytes) })}</p>
        {view.items.length === 0 ? (
          <div className="empty-state">
            <p>{t("trash.nothing")}</p>
            <p>{t("trash.nothingNote")}</p>
          </div>
        ) : (
          <>
            <div className="trash-bar">
              <Segmented role="tablist" aria-label={t("trash.filter")}>
                {(["all", "article", "space", "file"] as const).map((s) => (
                  <button key={s} type="button" role="tab" aria-selected={show === s} onClick={() => setShow(s)}>
                    {s === "all" ? t("trash.filterAll") : s === "article" ? t("trash.filterArticles")
                      : s === "space" ? t("trash.filterBoards") : t("trash.filterFiles")}
                  </button>
                ))}
              </Segmented>
              <button type="button" className="sm danger" disabled={busy} onClick={() => setAsking({ kind: "all" })}>{t("trash.empty")}</button>
            </div>
            {shown.length === 0
              ? <p className="empty-note">{t("trash.nothingOfKind")}</p>
              : (
                <ul className="trash-list">
                  <MakeRoom items=".trash-row" of={shown.map((i) => i.id).join()} />
                  {shown.map((item) => (
                    <TrashRow key={item.id} item={item} now={now} busy={busy}
                      onRestore={() => void restore(item)} onPurge={() => setAsking({ kind: "one", item })} />
                  ))}
                </ul>
              )}
          </>
        )}
      </section>
      {asking && (
        <ConfirmDialog
          title={asking.kind === "all" ? t("trash.emptyTitle")
            : asking.item.kind === "image" ? t("trash.purgeImageTitle") : asking.item.kind === "video" ? t("trash.purgeVideoTitle")
            : t("trash.purgeTitle", { title: asking.item.title })}
          body={asking.kind === "all" ? t("trash.emptyBody", { n: view.items.length })
            : isFile(asking.item) ? t("trash.purgeFileBody") : t("trash.purgeBody")}
          confirm={asking.kind === "one" ? t("trash.purgeConfirm") : t("trash.empty")}
          onConfirm={() => { const a = asking; setAsking(null); void (a.kind === "one" ? purge(a.item) : empty()); }}
          onClose={() => setAsking(null)} />
      )}
      {toast && (
        <div ref={leaving} className="toast" role="status">
          <span>{toast.text}</span>
          {toast.open && <button type="button" onClick={() => navigate(toast.open!)}>{t("trash.open")}</button>}
        </div>
      )}
    </>
  );
}

function TrashRow({ item, now, busy, onRestore, onPurge }: {
  item: TrashItem; now: number; busy: boolean; onRestore(): void; onPurge(): void;
}) {
  const days = trashDaysLeft(item.expiresAt, now);
  const left = days <= 1 ? t("trash.lastDay") : t("trash.daysLeft", { n: days });
  if (isFile(item)) return <FileRow item={item} now={now} busy={busy} left={left} warn={days <= 3} onPurge={onPurge} />;
  const kind = item.kind === "article" ? t("trash.article") : spaceKindName(item.boardKind ?? "free");
  const place = item.placeGone
    ? (item.kind === "article" ? t("trash.placeGone") : t("trash.groupGone"))
    : item.kind === "article" ? (item.place ?? t("trash.uncategorized")) : item.place;
  return (
    <li className="trash-row" data-id={item.id}>
      <span className="trash-icon" aria-hidden="true">{item.kind === "article" ? <DocsIcon size={18} /> : <SpacesIcon size={18} />}</span>
      <div className="trash-main">
        <span className="trash-title" title={item.title}>{item.title}</span>
        <span className="trash-meta">
          {[kind, place, t("trash.deletedAgo", { when: timeAgo(item.deletedAt, now) })].filter(Boolean).join(" · ")}
          <span className="trash-meta-left"> · {left}</span>
        </span>
      </div>
      <span className={days <= 3 ? "badge warn trash-left" : "badge trash-left"}>{left}</span>
      <button type="button" className="sm" disabled={busy} aria-label={t("trash.restoreName", { title: item.title })} onClick={onRestore}>
        {t("trash.restore")}
      </button>
      <Menu className="trash-menu" buttonClassName="icon-only sm" label={t("trash.more", { title: item.title })} floating disabled={busy}
        items={[{ label: t("trash.purge"), danger: true, run: onPurge }]}><DotsIcon /></Menu>
    </li>
  );
}

/** an image or video nothing uses: its picture, size and when it was found so; no 還原 (it has no place to go back to) */
function FileRow({ item, now, busy, left, warn, onPurge }: {
  item: TrashItem; now: number; busy: boolean; left: string; warn: boolean; onPurge(): void;
}) {
  const name = itemName(item);
  return (
    <li className="trash-row" data-id={item.id}>
      {item.kind === "image"
        ? <img className="trash-thumb" src={`/api/files/${item.id}/thumb`} alt="" loading="lazy" decoding="async" />
        : <span className="trash-thumb trash-thumb-video" aria-hidden="true"><VideoIcon size={18} /></span>}
      <div className="trash-main">
        <span className="trash-title">{name}</span>
        <span className="trash-meta">
          {[t("trash.unused"), t("trash.foundAgo", { when: timeAgo(item.deletedAt, now) }), sizeText(item.bytes ?? 0)].join(" · ")}
          <span className="trash-meta-left"> · {left}</span>
        </span>
      </div>
      <span className={warn ? "badge warn trash-left" : "badge trash-left"}>{left}</span>
      <Menu className="trash-menu" buttonClassName="icon-only sm" label={t("trash.more", { title: name })} floating disabled={busy}
        items={[{ label: t("trash.purge"), danger: true, run: onPurge }]}><DotsIcon /></Menu>
    </li>
  );
}
