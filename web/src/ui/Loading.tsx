import { t } from "../i18n";

// The site's loader: the logo's sticky note writes its two lines, then flips over and writes them again.
// "page" is centred in the empty page (with 載入中 under it), "sm" fits a side panel, a dialog or a list.
// It appears only after 0.2s (styles.css), so a quick load doesn't flash it.
export function Loading({ size = "page", className }: { size?: "page" | "sm"; className?: string }) {
  return (
    <div className={`loading loading-${size}${className ? ` ${className}` : ""}`} role="status">
      <svg className="loading-note" viewBox="0 0 64 64" aria-hidden="true">
        <path className="loading-paper" d="M12 10h40v30L40 52H12z" />
        <path className="loading-fold" d="M52 40H40v12z" />
        <path className="loading-line loading-line-1" d="M19 22h24" pathLength={24} />
        <path className="loading-line loading-line-2" d="M19 30h18" pathLength={18} />
        <g className="loading-pen">
          <path className="loading-pen-body" d="M18 20l3-9 4 2-5 8z" />
          <path className="loading-pen-tip" d="M18 20l1.2-3.4 1.8.9z" />
        </g>
      </svg>
      {size === "page" && <span className="loading-label" aria-hidden="true">{t("ui.loading")}<i>.</i><i>.</i><i>.</i></span>}
      <span className="visually-hidden">{t("ui.loadingLabel")}</span>
    </div>
  );
}
