import { useEffect, useMemo, useState } from "react";
import type { Editor } from "@tiptap/core";
import { loadedMath, loadMath } from "../cards/math-loader";
import { mathInnerHtml, selectedMath } from "../cards/math-node";
import type { MathRenderer } from "../cards/markdown";
import { t } from "../i18n";
import { unwrapMath } from "@think/shared";
import { Segmented } from "../ui/Segmented";
import { isImeKey } from "../ui/ime";

/**
 * The toolbar's 公式 box (文章裡的數學公式): LaTeX typed, in a line or a block of its own, drawn as it is typed. Puts a
 * formula at the cursor, or changes (or takes out) the formula selected (clicked in the article).
 */
export function MathPop({ editor, left, onClose }: { editor: Editor; left: number; onClose(): void }) {
  const editing = useMemo(() => selectedMath(editor), [editor]);
  const [tex, setTex] = useState(editing?.tex ?? "");
  const [display, setDisplay] = useState(editing?.display ?? false);
  const [render, setRender] = useState<MathRenderer | undefined>(() => loadedMath());
  useEffect(() => {
    if (render) return;
    let live = true;
    loadMath().then((m) => { if (live) setRender(() => m); }, () => {});
    return () => { live = false; };
  }, [render]);

  // LaTeX with its dollars (`$x$`, `$$x$$`, as an article writes it) is taken without them
  const typed = unwrapMath(tex);
  const shown = typed.display ?? display;
  // a kind picked takes the dollars off what was typed, so `$$…$$` can still be put in a line
  const choose = (block: boolean) => {
    if (typed.tex !== tex.trim()) setTex(typed.tex);
    setDisplay(block);
  };
  const apply = () => {
    if (!typed.tex) return;
    editor.chain().focus().setMath({ tex: typed.tex, display: shown }).run();
    onClose();
  };
  const remove = () => {
    editor.chain().focus().unsetMath().run();
    onClose();
  };
  // escaped, or drawn by Temml and sanitized (cards/math-render.ts)
  const preview = typed.tex ? mathInnerHtml(typed.tex, shown, render) : "";

  return (
    <span className="tool-pop math-pop" style={{ left }} role="group" aria-label={t("reader.math")}>
      <span className="math-pop-row">
        <Segmented role="group" aria-label={t("reader.mathKind")}>
          <button type="button" aria-pressed={!shown} onClick={() => choose(false)}>{t("reader.mathInline")}</button>
          <button type="button" aria-pressed={shown} onClick={() => choose(true)}>{t("reader.mathBlock")}</button>
        </Segmented>
      </span>
      <textarea aria-label={t("reader.mathTex")} placeholder="\sqrt{a}" value={tex} rows={shown ? 3 : 1} autoFocus spellCheck={false}
        onChange={(e) => setTex(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !isImeKey(e)) { e.preventDefault(); apply(); }
          if (e.key === "Escape") { e.preventDefault(); onClose(); editor.commands.focus(); }
        }} />
      <span className={`math-preview${shown ? " math-block" : ""}`} aria-live="polite" aria-label={t("reader.mathPreview")}
        dangerouslySetInnerHTML={{ __html: preview }} />
      <span className="math-pop-row">
        <button type="button" className="sm primary" disabled={!typed.tex} onClick={apply}>{t("reader.apply")}</button>
        {editing && <button type="button" className="sm" onClick={remove}>{t("cards.remove")}</button>}
      </span>
    </span>
  );
}
