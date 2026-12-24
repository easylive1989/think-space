import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BACKGROUND_COLORS, PICKER_TEXT_COLORS, type BackgroundColor, type TextColor } from "@think/shared";
import { BACKGROUND_NAMES, TEXT_COLOR_HEX, TEXT_COLOR_NAMES } from "./text-colors";
import { t } from "../i18n";

const BAR_HEIGHT = 36;

/**
 * The palette above a card being edited: colors the selected words, or gives them a background (文字底色, square). Lives in document.body like the mention
 * menu (a card clips its overflow), and keeps focus and the selection in the editor.
 */
export function TextColorBar({ editor, anchor }: { editor: Editor; anchor: RefObject<HTMLElement | null> }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      empty: e.state.selection.empty,
      color: (e.getAttributes("textColor").color as TextColor | undefined) ?? null,
      background: (e.getAttributes("textBackground").color as BackgroundColor | undefined) ?? null,
    }),
  });
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  // a passive effect: the anchor is the editor's parent, whose ref is not attached yet in this component's layout effects
  useEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      // above the card, or below it when the card reaches the top of the screen
      const next = { left: r.left, top: r.top >= BAR_HEIGHT + 8 ? r.top - BAR_HEIGHT - 6 : r.bottom + 6 };
      setAt((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next));
    };
    place();
    // the card moves when the window resizes or a phone's keyboard opens (visualViewport)
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [anchor, state]);

  const pick = (color: TextColor | null) => {
    const chain = editor.chain().focus();
    (color ? chain.setTextColor(color) : chain.unsetTextColor()).run();
  };
  const pickBackground = (color: BackgroundColor | null) => {
    const chain = editor.chain().focus();
    (color ? chain.setTextBackground(color) : chain.unsetTextBackground()).run();
  };
  const backgroundButton = (color: BackgroundColor | null) => {
    const label = color ? t("cards.textBackground", { name: BACKGROUND_NAMES[color] }) : t("cards.backgroundNone");
    return (
      <button key={`bg-${color ?? "none"}`} type="button" className={`text-color background${color ? ` tb-${color}` : " background-none"}`}
        aria-label={label} title={label}
        aria-pressed={state?.background === color && !state.empty}
        disabled={state?.empty ?? true}
        onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
        onClick={() => pickBackground(color)} />
    );
  };
  const button = (color: TextColor | null) => {
    const name = color ? TEXT_COLOR_NAMES[color] : t("cards.colorDefault");
    return (
      <button key={color ?? "none"} type="button" className={`text-color${color ? "" : " none"}`}
        style={color ? { background: TEXT_COLOR_HEX[color] } : undefined}
        aria-label={t("cards.textColor", { name })} title={t("cards.textColor", { name })}
        aria-pressed={state?.color === color && !state.empty}
        disabled={state?.empty ?? true}
        onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
        onClick={() => pick(color)} />
    );
  };

  return createPortal(
    <div className="text-color-bar" role="group" aria-label={t("cards.textColorLabel")}
      style={at ? { left: at.left, top: at.top } : { visibility: "hidden" }}>
      {PICKER_TEXT_COLORS.map(button)}
      {button(null)}
      <span className="tool-sep" aria-hidden="true" />
      {BACKGROUND_COLORS.map(backgroundButton)}
      {backgroundButton(null)}
    </div>,
    document.body,
  );
}
