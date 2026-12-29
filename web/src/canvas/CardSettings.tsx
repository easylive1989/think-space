import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { stickyColorName } from "../i18n/names";
import { CARD_FONT_SIZES, PLAIN_NOTE_COLOR, type CardPlacement, type CardTextAlign, type CardVerticalAlign } from "@think/shared";
import { api, ApiError } from "../api/client";
import { STICKY_COLORS } from "./new-card";
import { iconProps } from "./icon-props";
import { t } from "../i18n";
import { isImeKey } from "../ui/ime";

/** edits the selected image's or embed's title; commits once, on Enter or when leaving the field, only if it changed */
function TitleField({ label, title, onCommit }: { label: string; title: string; onCommit(title: string): void }) {
  const [value, setValue] = useState(title);
  const committed = useRef(title);
  useEffect(() => { setValue(title); committed.current = title; }, [title]);
  const commit = () => {
    if (value === committed.current) return;
    committed.current = value;
    onCommit(value);
  };
  return (
    <input aria-label={label} placeholder={label} value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !isImeKey(e)) commit(); }}
      onBlur={commit} />
  );
}


/** lines of text pushed to one side, like the alignment buttons of a word processor */
const TEXT_ALIGNS: { align: CardTextAlign; label: string; lines: string }[] = [
  { align: "left", label: t("canvas.alignLeft"), lines: "M3.5 5h13M3.5 8.5h8M3.5 12h13M3.5 15.5h8" },
  { align: "center", label: t("canvas.alignCenter"), lines: "M3.5 5h13M6 8.5h8M3.5 12h13M6 15.5h8" },
  { align: "right", label: t("canvas.alignRight"), lines: "M3.5 5h13M8.5 8.5h8M3.5 12h13M8.5 15.5h8" },
];
const VERTICAL_ALIGNS: { align: CardVerticalAlign; label: string; lines: string }[] = [
  { align: "top", label: t("canvas.alignTop"), lines: "M3.5 3.5h13M6.5 7h7M6.5 10h7" },
  { align: "middle", label: t("canvas.alignMiddle"), lines: "M6.5 8.25h7M6.5 11.75h7M3.5 3.5h13M3.5 16.5h13" },
  { align: "bottom", label: t("canvas.alignBottom"), lines: "M3.5 16.5h13M6.5 10h7M6.5 13h7" },
];

/** the settings of what is selected; each part only when it applies */
export type CardSettingsProps = {
  /** the selected image's title; null or undefined when not exactly one image is selected */
  imageTitle?: string | null;
  onImageTitle(title: string): void;
  /** the selected embed's title, like imageTitle */
  embedTitle?: string | null;
  onEmbedTitle(title: string): void;
  /** the selected cards' font size; "mixed" when they differ, null when no card is selected */
  cardFontSize: number | "mixed" | null;
  onFontSize(size: number): void;
  /** the selected cards' alignment, each "mixed" when they differ; null when no card is selected */
  cardAlign: { textAlign: CardTextAlign | "mixed"; verticalAlign: CardVerticalAlign | "mixed" } | null;
  onAlign(change: { textAlign?: CardTextAlign; verticalAlign?: CardVerticalAlign }): void;
  /** stickies (rectangle, ellipse and 文字 cards among them) are selected: their colours */
  stickySelected: boolean;
  onColor(color: string): void;
  /** one highlight's card is selected: its highlight's settings */
  highlight?: HighlightSettings;
};

/**
 * Opening what a highlight's card is from, when that is a book or an article still there. A highlight is changed and
 * deleted on the card wall (/cards), not on a space (2026-11-24).
 */
interface HighlightSettings {
  onOpenSource(): void;
}

const anySetting = (p: CardSettingsProps) =>
  p.imageTitle != null || p.embedTitle != null || p.stickySelected || p.cardFontSize !== null || p.cardAlign !== null || !!p.highlight;

function Highlight({ onOpenSource, className }: HighlightSettings & { className: string }) {
  return (
    <div className={`${className} highlight-actions`}>
      <button className="highlight-action" onClick={onOpenSource}>{t("canvas.openSource")}</button>
    </div>
  );
}

const FontSizes = ({ size, onSize, className }: { size: number | "mixed"; onSize(size: number): void; className: string }) => (
  <div className={className} role="group" aria-label={t("canvas.fontSize")}>
    {CARD_FONT_SIZES.map(({ label, size: s }) => (
      <button key={s} className={size === s ? "font-size active" : "font-size"} aria-label={t("canvas.fontSizeOf", { label })}
        title={t("canvas.fontSizeIs", { label })} aria-pressed={size === s} onClick={() => onSize(s)}>{label}</button>
    ))}
  </div>
);

function Aligns<A extends string>({ name, aligns, current, onAlign, className }: {
  name: string; aligns: { align: A; label: string; lines: string }[]; current: A | "mixed"; onAlign(a: A): void; className: string;
}) {
  return (
    <div className={className} role="group" aria-label={name}>
      {aligns.map(({ align, label, lines }) => (
        <button key={align} className={current === align ? "text-align active" : "text-align"} aria-label={label} title={label}
          aria-pressed={current === align} onClick={() => onAlign(align)}>
          <svg {...iconProps}><path d={lines} /></svg>
        </button>
      ))}
    </div>
  );
}

const Swatches = ({ onColor }: { onColor(color: string): void }) => (
  <>
    {STICKY_COLORS.map((c) => (
      <button key={c} className="swatch" style={{ background: c }} aria-label={t("canvas.stickyColor", { color: stickyColorName(c) })} onClick={() => onColor(c)} />
    ))}
    <button className="swatch plain" style={{ background: PLAIN_NOTE_COLOR }} aria-label={t("canvas.stickyWhite")} title={t("canvas.white")} onClick={() => onColor(PLAIN_NOTE_COLOR)} />
  </>
);

/** in one line under the title, where Excalidraw has no panel of its own to join (a phone) */
export function CardSettingsRow(props: CardSettingsProps) {
  if (!anySetting(props)) return null;
  return (
    <div className="canvas-selection">
      {props.imageTitle != null && <TitleField label={t("canvas.imageTitle")} title={props.imageTitle} onCommit={props.onImageTitle} />}
      {props.embedTitle != null && <TitleField label={t("canvas.embedTitle")} title={props.embedTitle} onCommit={props.onEmbedTitle} />}
      {props.cardFontSize !== null && <FontSizes className="font-sizes" size={props.cardFontSize} onSize={props.onFontSize} />}
      {props.cardAlign !== null && (
        <>
          <Aligns className="text-aligns" name={t("canvas.alignH")} aligns={TEXT_ALIGNS} current={props.cardAlign.textAlign} onAlign={(a) => props.onAlign({ textAlign: a })} />
          <Aligns className="text-aligns" name={t("canvas.alignV")} aligns={VERTICAL_ALIGNS} current={props.cardAlign.verticalAlign} onAlign={(a) => props.onAlign({ verticalAlign: a })} />
        </>
      )}
      {props.stickySelected && <Swatches onColor={props.onColor} />}
      {props.highlight && <Highlight className="highlight-row" {...props.highlight} />}
    </div>
  );
}

/** 被提到 N · 共用 N for the one selected element; opens the info panel at it */
function Relations({ elementId, shareable, placements = [], refreshKey, onOpen }: RelationsProps) {
  /** what mentions it: null while loading, "error" when that cannot be had */
  const [mentionedBy, setMentionedBy] = useState<number | null | "error">(null);
  // read again after each save, keeping the last count meanwhile (another element: a new Relations, see its key)
  useEffect(() => {
    let alive = true;
    api.relations(elementId).then(
      (rel) => { if (alive) setMentionedBy(rel.mentionedBy.length); },
      // not saved yet: nothing can mention it
      (err) => { if (alive) setMentionedBy(err instanceof ApiError && err.status === 404 ? 0 : "error"); },
    );
    return () => { alive = false; };
  }, [elementId, refreshKey]);
  const text = [
    mentionedBy === "error" ? t("canvas.view") : t("canvas.mentionedBy", { n: mentionedBy ?? "…" }),
    ...(shareable ? [t("canvas.sharedIn", { n: placements.length })] : []),
  ].join(" · ");
  return <button className="card-relations" aria-label={t("canvas.relationsOf", { text })} title={t("canvas.relationsHint")} onClick={onOpen}>{text}</button>;
}

type RelationsProps = {
  elementId: string;
  /** a card or an embed, which can be in several spaces */
  shareable: boolean;
  /** its copies in other spaces */
  placements?: CardPlacement[];
  /** the counts are read again when it changes (after each save) */
  refreshKey: unknown;
  onOpen(): void;
};

// presses never reach Excalidraw from here (its handler is on its own element in React's tree, which this panel,
// portalled from the page, is not in), but it hears releases on the document: an arrow's rebinds arrows
const keepKeyUps = (e: KeyboardEvent) => e.stopPropagation();

/**
 * At the top of Excalidraw's own panel for the selected elements (portalled there; see panel-host), in its rows'
 * look: the cards' 字級, 對齊 and 顏色, an image's or embed's title, and 關聯. With only cards selected, `outline`
 * folds away Excalidraw's settings for their thin frame, which follow right under it (styles.css).
 */
export function CardSettingsPanel(props: CardSettingsProps & {
  /** the one selected element; absent when several, or none, are */
  relations?: RelationsProps;
  /** only cards are selected */
  outline?: { open: boolean; onToggle(): void };
}) {
  if (!anySetting(props) && !props.relations && !props.outline) return null;
  return (
    <div className="card-settings" onKeyUp={keepKeyUps}>
      {props.imageTitle != null && (
        <fieldset><legend>{t("canvas.imageTitle")}</legend><TitleField label={t("canvas.imageTitle")} title={props.imageTitle} onCommit={props.onImageTitle} /></fieldset>
      )}
      {props.embedTitle != null && (
        <fieldset><legend>{t("canvas.embedTitle")}</legend><TitleField label={t("canvas.embedTitle")} title={props.embedTitle} onCommit={props.onEmbedTitle} /></fieldset>
      )}
      {props.cardFontSize !== null && (
        <fieldset><legend>{t("canvas.textSize")}</legend><FontSizes className="buttonList" size={props.cardFontSize} onSize={props.onFontSize} /></fieldset>
      )}
      {props.cardAlign !== null && (
        <fieldset>
          <legend>{t("canvas.textAlign")}</legend>
          <Aligns className="buttonList" name={t("canvas.alignH")} aligns={TEXT_ALIGNS} current={props.cardAlign.textAlign} onAlign={(a) => props.onAlign({ textAlign: a })} />
          <Aligns className="buttonList" name={t("canvas.alignV")} aligns={VERTICAL_ALIGNS} current={props.cardAlign.verticalAlign} onAlign={(a) => props.onAlign({ verticalAlign: a })} />
        </fieldset>
      )}
      {props.stickySelected && <fieldset><legend>{t("canvas.color")}</legend><div className="buttonList swatches"><Swatches onColor={props.onColor} /></div></fieldset>}
      {props.highlight && <fieldset><legend>{t("canvas.highlight")}</legend><Highlight className="buttonList" {...props.highlight} /></fieldset>}
      {props.relations && <fieldset><legend>{t("canvas.relations")}</legend><Relations key={props.relations.elementId} {...props.relations} /></fieldset>}
      {props.outline && (
        <button className="card-outline-toggle" aria-expanded={props.outline.open} onClick={props.outline.onToggle}>
          {t("canvas.frame")}<svg {...iconProps} width={12} height={12}><path d={props.outline.open ? "m5 12.5 5-5 5 5" : "m5 7.5 5 5 5-5"} /></svg>
        </button>
      )}
    </div>
  );
}
