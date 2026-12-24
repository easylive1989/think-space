import { memo, useState } from "react";
import { t } from "../i18n";

/**
 * Frames a 互動頁 (an uploaded HTML page, docs/superpowers/specs/2026-11-21-interactive-pages-design.md): its scripts
 * run, in an opaque origin, never as the site (no allow-same-origin); the page itself is also sent under a CSP that
 * sandboxes it the same and lets it reach no network.
 */
const HTML_PAGE_SANDBOX = "allow-scripts";
const pageSrc = (page: string) => `/api/pages/${page}`;

const PageIcon = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="m10 9-3 3 3 3M14 9l3 3-3 3" />
  </svg>
);

type State = "idle" | "checking" | "live" | "missing";

/**
 * A 互動頁卡 (page card): nothing is framed until it is started, so a space with many pages opens as fast as one
 * without (P1). Its cover (an image the owner chose, shown small) or an icon, its name, 開始 and 開新分頁. Starting
 * first asks whether the page is there: one gone, or one a visitor may not see, reads 找不到這個互動頁 alike.
 */
function PageCardViewInner({ page, title, cover }: { page: string; title: string; cover?: string }) {
  const [state, setState] = useState<State>("idle");
  const name = title.trim() || t("canvas.page");
  const start = async () => {
    setState("checking");
    try {
      const res = await fetch(pageSrc(page), { method: "HEAD", credentials: "same-origin" });
      setState(res.ok ? "live" : "missing");
    } catch {
      setState("missing");
    }
  };
  const open = <a className="embed-open" href={pageSrc(page)} target="_blank" rel="noopener noreferrer">{t("canvas.openTab")}</a>;

  if (state === "live") {
    return (
      <div className="embed page-card live">
        <iframe className="embed-frame" src={pageSrc(page)} title={name} sandbox={HTML_PAGE_SANDBOX} referrerPolicy="no-referrer" />
        <footer className="embed-foot">
          <div className="embed-name"><span className="embed-title" title={name}>{name}</span><span className="embed-host">{t("canvas.page")}</span></div>
          {open}
          <button className="embed-toggle" onClick={() => setState("idle")}>{t("canvas.collapse")}</button>
        </footer>
      </div>
    );
  }
  return (
    <div className="embed page-card">
      <div className={`page-card-cover${cover ? " has-image" : ""}`}>
        {cover ? <img src={`/api/files/${cover}/thumb`} alt="" loading="lazy" decoding="async" /> : <PageIcon />}
      </div>
      <footer className="embed-foot">
        <div className="embed-name">
          <span className="embed-title" title={name}>{name}</span>
          <span className="embed-host">{state === "missing" ? t("canvas.pageMissing") : t("canvas.page")}</span>
        </div>
        {state !== "missing" && open}
        {state !== "missing" && (
          <button className="embed-toggle" disabled={state === "checking"} onClick={() => void start()}>{t("canvas.start")}</button>
        )}
      </footer>
    </div>
  );
}

/** Excalidraw re-renders every mounted embeddable on each frame; only what it shows should cost a render (P1) */
export const PageCardView = memo(PageCardViewInner);
