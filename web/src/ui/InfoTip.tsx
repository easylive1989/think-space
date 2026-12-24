import { useId, type ReactNode } from "react";

/** where `popover="hint"` is unknown it falls back to `manual`, which a click would leave open for good: those browsers get `auto` as it opens */
let hintChecked = false;
function hintFallback() {
  if (hintChecked || typeof document === "undefined") return;
  hintChecked = true;
  const probe = document.createElement("div");
  probe.popover = "hint" as never;
  if (probe.popover === "hint") return;
  // beforetoggle: the type is read after it, and changing an open popover's type closes it
  document.addEventListener("beforetoggle", (e) => {
    const target = e.target as HTMLElement;
    if ((e as ToggleEvent).newState === "open" && target.getAttribute?.("popover") === "hint" && target.classList.contains("info-tip-pop")) {
      target.popover = "auto";
    }
  }, true);
}

/**
 * a toggletip: an ⓘ (or the `icon` given) beside something, whose words open on hover, focus or long-press (`interestfor`)
 * and on a click or tap (`popovertarget`); Escape, a click elsewhere or losing interest closes them
 */
export function InfoTip(props: { label: string; children: ReactNode; icon?: ReactNode; className?: string }) {
  const id = useId();
  hintFallback();
  return (
    <>
      <button type="button" className={props.className ? `info-tip ${props.className}` : "info-tip"} aria-label={props.label}
        popoverTarget={id} popoverTargetAction="show" {...{ interestfor: id }}>
        {props.icon ?? (
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <path d="M8 7.2v4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <circle cx="8" cy="4.9" r="0.9" fill="currentColor" />
          </svg>
        )}
      </button>
      <div id={id} popover={"hint" as never} role="tooltip" className="info-tip-pop">{props.children}</div>
    </>
  );
}
