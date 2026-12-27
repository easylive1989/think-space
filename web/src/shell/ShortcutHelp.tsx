import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "wouter";
import { gotoTargets, pageKeys, usePageKeysVersion } from "./shortcuts";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** ⌘ on a Mac, Ctrl elsewhere */
const MOD = MAC ? "⌘" : "Ctrl";

/** one row: the keys (each a <kbd>, `then` between a sequence's), what they do */
function Row({ keys, what }: { keys: ReactNode; what: string }) {
  return <li className="shortcut-row"><span className="shortcut-what">{what}</span><span className="shortcut-keys">{keys}</span></li>;
}
const combo = (key: string) => <><kbd>{MOD}</kbd><kbd>{key}</kbd></>;
const sequence = (a: string, b: string) => <><kbd>{a}</kbd><span className="shortcut-then">{t("help.then")}</span><kbd>{b}</kbd></>;

/**
 * The list of keys, opened by ?: everywhere, and the open page's own (only those it offers now). A modal <dialog>
 * (Escape, a press outside it or × close it; the focus goes back where it was); downloaded when first asked for.
 */
export function ShortcutHelp({ onClose }: { onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  usePageKeysVersion();
  const page = pageKeys();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    const closed = () => onClose();
    el.addEventListener("close", closed);
    return () => { el.removeEventListener("close", closed); if (el.open) el.close(); before?.focus?.(); };
  }, []);

  return (
    <dialog ref={dialogLeaves} className="modal shortcut-help" aria-labelledby="shortcut-help-title" {...{ closedby: "any" }}>
      <div className="shortcut-help-body">
        <div className="shortcut-help-head">
          <h2 id="shortcut-help-title">{t("help.title")}</h2>
          <button type="button" className="icon-only" aria-label={t("ui.close")} title={t("ui.close")} onClick={() => dialog.current?.close()}>×</button>
        </div>
        <div className="shortcut-groups">
          <section aria-labelledby="shortcut-global">
            <h3 id="shortcut-global">{t("help.global")}</h3>
            <ul>
              <Row keys={<kbd>?</kbd>} what={t("help.list")} />
              <Row keys={<><kbd>/</kbd><span className="shortcut-then">{t("help.or")}</span>{combo("K")}</>} what={t("help.search")} />
              <Row keys={combo("J")} what={t("help.ask")} />
              {gotoTargets(__TRIAL__).map((g) => <Row key={g.key} keys={sequence("g", g.key)} what={t("help.goto", { place: t(g.label) })} />)}
            </ul>
          </section>
          {page && page.keys.length > 0 && (
            <section aria-labelledby="shortcut-page">
              <h3 id="shortcut-page">{t(page.group)}</h3>
              <ul>{page.keys.map((k) => <Row key={k.key} keys={<kbd>{k.key}</kbd>} what={t(k.label)} />)}</ul>
            </section>
          )}
        </div>
        <p className="shortcut-note muted">
          {t("help.offNote")} <Link href="/settings/reading" onClick={() => dialog.current?.close()}>{t("help.toSettings")}</Link>
        </p>
      </div>
    </dialog>
  );
}
