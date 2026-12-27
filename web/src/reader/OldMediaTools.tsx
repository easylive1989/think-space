import { useEffect, useRef, useState, type RefObject } from "react";
import { api, ApiError } from "../api/client";
import { Menu } from "../ui/Menu";
import { DotsIcon } from "../shell/icons";
import { t } from "../i18n";
import { forgetMedia, markGone, mediaOf, useGoneMedia } from "./gone-media";
import { useLeaving } from "../ui/leaving";

type Picked = { id: string; kind: "image" | "video"; top: number; right: number };

/**
 * 版本歷史: ⋯ over an image or video of an old version (on hover, or a tap on a phone), with 永久刪除這張圖片…, for one
 * only old versions still show (docs/superpowers/specs/2026-12-19-unused-images-design.md). Asked first in a modal
 * <dialog>, which says so instead when anything else still uses it. A deleted one, and one deleted before, is drawn
 * as 「圖片已刪除」.
 */
export function OldMediaTools({ root, html }: { root: RefObject<HTMLElement | null>; html: unknown }) {
  const [at, setAt] = useState<Picked | null>(null);
  const [asking, setAsking] = useState<Picked | null>(null);
  useGoneMedia(root, html);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const pick = (e: Event) => {
      const target = e.target instanceof Element ? e.target : null;
      const media = target && mediaOf(target);
      if (!target || !media) return;
      const box = el.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      setAt({ ...media, top: r.top - box.top + el.scrollTop, right: box.right - r.right });
    };
    el.addEventListener("pointerover", pick);
    el.addEventListener("click", pick);
    return () => { el.removeEventListener("pointerover", pick); el.removeEventListener("click", pick); };
  }, [root, html]);

  return (
    <>
      {at && (
        <div className="old-media-tools" style={{ top: at.top, right: at.right }}>
          <Menu className="old-media-menu" buttonClassName="icon-only sm bordered" floating
            label={at.kind === "image" ? t("media.imageMore") : t("media.videoMore")}
            items={[{ label: at.kind === "image" ? t("media.removeImage") : t("media.removeVideo"), danger: true, run: () => setAsking(at) }]}>
            <DotsIcon />
          </Menu>
        </div>
      )}
      {asking && (
        <RemoveDialog media={asking} onClose={() => setAsking(null)}
          onRemoved={() => { if (root.current) markGone(root.current, asking.id); setAt(null); setAsking(null); }} />
      )}
    </>
  );
}

/** asks before an image goes for good: 取消 has the focus, so Enter does not delete; one in use is only told so */
function RemoveDialog({ media, onClose, onRemoved }: { media: Picked; onClose(): void; onRemoved(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const [state, setState] = useState<"looking" | "free" | "in_use" | "failed">("looking");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); before?.focus?.(); };
  }, []);
  useEffect(() => {
    let live = true;
    api.mediaStatus(media.id).then((s) => live && setState(s.inUse ? "in_use" : "free"), () => live && setState("failed"));
    return () => { live = false; };
  }, [media.id]);
  const remove = async () => {
    setBusy(true);
    try {
      await api.removeMedia(media.id);
      forgetMedia(media.id, media.kind);
      onRemoved();
    } catch (err) {
      setState(err instanceof ApiError && err.status === 409 ? "in_use" : "failed");
    } finally {
      setBusy(false);
    }
  };
  const image = media.kind === "image";
  return (
    <dialog ref={dialogLeaves} className="modal trash-confirm" aria-labelledby="media-remove-title" aria-describedby="media-remove-body"
      {...{ closedby: "any" }} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div className="trash-confirm-body">
        <h2 id="media-remove-title">{image ? t("media.removeImageTitle") : t("media.removeVideoTitle")}</h2>
        <p id="media-remove-body" role={state === "failed" ? "alert" : undefined}>
          {state === "in_use" ? (image ? t("media.imageInUse") : t("media.videoInUse"))
            : state === "failed" ? t("media.failed")
            : image ? t("media.removeImageBody") : t("media.removeVideoBody")}
        </p>
        <div className="modal-actions">
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>{state === "in_use" ? t("ui.close") : t("ui.cancel")}</button>
          {state !== "in_use" && (
            <button type="button" className="danger" disabled={state !== "free" || busy} onClick={() => void remove()}>{t("media.removeOk")}</button>
          )}
        </div>
      </div>
    </dialog>
  );
}
