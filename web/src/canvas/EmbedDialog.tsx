import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { parseEmbedUrl } from "@think/shared";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { leaving } from "../ui/leaving";

/** asks for the link (and an optional title) of a web page or video to place on the canvas */
export function EmbedDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (embed: { url: string; title: string }) => void }) {
  const modalRef = useModalFocus<HTMLFormElement>();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    // focus goes back to the 嵌入 button when the box closes
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    if (!parseEmbedUrl(url)) { setInvalid(true); return; }
    onSubmit({ url: url.trim(), title: title.trim() });
  }

  const onKeyDown = (e: KeyboardEvent) => {
    // Excalidraw must not take typed letters as tool shortcuts
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="embed-title" onKeyDown={onKeyDown} onSubmit={submit}>
        <h2 id="embed-title">{t("canvas.embedHint")}</h2>
        <label className="modal-field">
          <span>{t("canvas.url")}</span>
          <input autoFocus inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={url}
            onChange={(e) => { setUrl(e.target.value); setInvalid(false); }} />
        </label>
        <label className="modal-field">
          <span>{t("canvas.titleOptional")}</span>
          <input placeholder={t("canvas.titleExample")} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <p className="modal-note">{t("canvas.embedNote")}</p>
        {invalid && <p className="error" role="alert">{t("canvas.urlInvalid")}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={!url.trim()}>{t("ui.add")}</button>
        </div>
      </form>
    </div>
  );
}
