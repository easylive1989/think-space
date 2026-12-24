import { HIGHLIGHT_COLORS, type HighlightColor } from "@think/shared";
import { HIGHLIGHT_COLOR_LABEL } from "./highlight-colors";
import { t } from "../i18n";

/** the four colours of a highlight, one of them chosen */
export function HighlightColors({ value, onChange, label = t("highlight.colors"), disabled }: {
  value: HighlightColor | null; onChange(color: HighlightColor): void; label?: string; disabled?: boolean;
}) {
  return (
    <div className="hl-colors" role="radiogroup" aria-label={label}>
      {HIGHLIGHT_COLORS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={HIGHLIGHT_COLOR_LABEL[c]}
          title={HIGHLIGHT_COLOR_LABEL[c]} className={`swatch hl-swatch hl-${c}`} disabled={disabled} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}
