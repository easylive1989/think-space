import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { LOOP_KEY_MAX, LOOP_NAME_MAX, LOOPS_MAX, type FoundLoop } from "@think/shared";
import { t } from "../i18n";
import { loopPath, type LocalDiagram } from "./loop-doc";
import { loopKindName } from "../i18n/names";
import { isImeKey } from "../ui/ime";

/**
 * 迴路: every loop of the diagram (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 5), a card at the right of
 * it or (a phone, a narrow panel) a drawer at the bottom. A row lights its loop; the owner names a loop in place and
 * hides or shows its mark.
 */
export function LoopList(props: {
  diagram: LocalDiagram;
  loops: readonly FoundLoop[];
  /** more loops than are listed */
  more: boolean;
  names: ReadonlyMap<string, string>;
  hidden: ReadonlySet<string>;
  lit: string | null;
  onLight(key: string | null): void;
  owner: boolean;
  drawer: boolean;
  onRename(key: string, name: string): void;
  onHide(key: string, hidden: boolean): void;
  onClose(): void;
}) {
  const [naming, setNamingState] = useState<{ key: string; value: string } | null>(null);
  // opened from a button (迴路): focus comes in, and leaves back to that button; opened from the diagram, it stays there
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (opener?.tagName === "BUTTON") head.current?.focus();
  }, [opener]);
  const close = () => {
    props.onClose();
    if (opener?.tagName === "BUTTON" && opener.isConnected) opener.focus();
  };
  // what is being typed, for done(): the input's blur when it is taken away (Chrome sends one) comes after Esc or Enter
  // ended it, and must neither save a cancelled name nor save it twice
  const namingRef = useRef<{ key: string; value: string } | null>(null);
  const setNaming = (n: { key: string; value: string } | null) => {
    namingRef.current = n;
    setNamingState(n);
  };
  const done = (how: "commit" | "cancel") => {
    const n = namingRef.current;
    if (!n) return;
    setNaming(null);
    if (how === "commit") props.onRename(n.key, n.value);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && !naming) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  return (
    <section className={`diagram-box loop-list${props.drawer ? " drawer" : ""}`} role="dialog" aria-label={t("loop.loops")} onKeyDown={onKeyDown}>
      <header className="diagram-box-head">
        <h2 ref={head} tabIndex={-1}>{t("loop.loops")}</h2>
        <button type="button" className="icon-only" aria-label={t("ui.close")} title={t("loop.closeEsc")} onClick={close}>✕</button>
      </header>
      {props.loops.length === 0 ? (
        <p className="empty-note loop-list-empty">{t("loop.noLoops")}</p>
      ) : (
        <ul className="loop-rows" role="list">
          {props.loops.map((loop) => {
            const name = props.names.get(loop.key);
            const hidden = props.hidden.has(loop.key);
            const lit = props.lit === loop.key;
            return (
              <li key={loop.key} className={`loop-row${lit ? " lit" : ""}`} data-loop={loop.key}>
                <button type="button" className="loop-row-main" aria-pressed={lit}
                  aria-label={t("loop.rowSaid", { loop: name ? `${loop.label} ${loopKindName(loop.kind)} ${name}` : `${loop.label} ${loopKindName(loop.kind)}`, path: loopPath(props.diagram, loop) })}
                  onClick={() => props.onLight(lit ? null : loop.key)}>
                  <span className={`loop-badge ${loop.kind === "R" ? "reinforcing" : "balancing"}`}>{loop.label}</span>
                  <span className="loop-row-kind">{loopKindName(loop.kind)}</span>
                  {name && naming?.key !== loop.key && <span className="loop-row-name">{name}</span>}
                  <span className="loop-row-path">{loopPath(props.diagram, loop)}</span>
                </button>
                {naming?.key === loop.key ? (
                  <input className="loop-name-input" aria-label={t("loop.nameOf", { label: loop.label })} value={naming.value} maxLength={LOOP_NAME_MAX} autoFocus
                    placeholder={t("loop.namePlaceholder")}
                    onChange={(e) => { const n = namingRef.current; if (n) setNaming({ ...n, value: e.target.value }); }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !isImeKey(e)) { e.preventDefault(); done("commit"); }
                      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done("cancel"); }
                    }}
                    onBlur={() => done("commit")} />
                ) : props.owner && loop.key.length <= LOOP_KEY_MAX && (
                  <div className="loop-row-tools">
                    <button type="button" className="sm" onClick={() => setNaming({ key: loop.key, value: name ?? "" })}>{name ? t("loop.rename") : t("loop.giveName")}</button>
                    <button type="button" className="sm" aria-pressed={hidden} onClick={() => props.onHide(loop.key, !hidden)}>
                      {hidden ? t("loop.showMark") : t("loop.hideMark")}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {props.more && <p className="empty-note loop-list-more">{t("loop.more", { n: LOOPS_MAX })}</p>}
    </section>
  );
}
