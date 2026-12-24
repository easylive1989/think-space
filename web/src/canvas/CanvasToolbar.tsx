import type { ReactNode } from "react";
import { CanvasTitle } from "./CanvasTitle";
import { PlusIcon } from "../shell/icons";
import { Menu } from "../ui/Menu";
import { CardSettingsRow, type CardSettingsProps } from "./CardSettings";
import { iconProps } from "./icon-props";
import { CanvasNav, keepCanvasKeys } from "./CanvasNav";
import { t } from "../i18n";

export { CanvasNav };

const StickyIcon = () => (
  <svg {...iconProps}>
    <path d="M4 3.5h12a.5.5 0 0 1 .5.5v8L12 16.5H4a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5Z" />
    <path d="M16.5 12H12.5a.5.5 0 0 0-.5.5v4" />
  </svg>
);

const EmbedIcon = () => (
  <svg {...iconProps}>
    <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
    <path d="M8.5 8v4l3.5-2z" />
  </svg>
);

/** a highlighter's tip over a stroke of it: the highlights, from readers or typed in */
const HighlighterIcon = () => (
  <svg {...iconProps}>
    <path d="m11.5 4.5 4 4-6.5 6.5H5v-4z" />
    <path d="M3.5 17h7" />
  </svg>
);


type CardButtonHandlers = { onAddSticky(): void; onAddEmbed(): void };
/** what each button says out loud (`name`, holding the word it shows), its tooltip, and what it does */
const CARD_BUTTONS: { word: string; name: string; title: string; Icon: () => ReactNode; run(h: CardButtonHandlers): void }[] = [
  { word: t("canvas.sticky"), name: t("canvas.addSticky"), title: t("canvas.addSticky"), Icon: StickyIcon, run: (h) => h.onAddSticky() },
  { word: t("canvas.embed"), name: t("canvas.embedHint"), title: t("canvas.embedHint"), Icon: EmbedIcon, run: (h) => h.onAddEmbed() },
];

/** a phone's card buttons: Excalidraw has no footer there, so they open from a ＋ at the bottom right */
export function CanvasAddMenu(props: CardButtonHandlers & { onHighlights(): void }) {
  return (
    <Menu className="canvas-add" label={t("canvas.addCard")} items={[
      ...CARD_BUTTONS.map(({ name, Icon, run }) => ({ label: name, icon: <Icon />, run: () => run(props) })),
      { label: t("canvas.highlight"), icon: <HighlighterIcon />, divided: true, run: props.onHighlights },
    ]}><PlusIcon size={26} /></Menu>
  );
}

/**
 * The card buttons along the bottom, in Excalidraw's footer: each with its word, then the highlights. A card from
 * another space comes in through search (🔍 at the top right), whose results can be added here. Excalidraw's own
 * tools stay alone in the top row.
 */
export function CanvasCardBar(props: CardButtonHandlers & { onHighlights(): void }) {
  return (
    <div className="card-bar" role="group" aria-label={t("canvas.cards")} onKeyDown={keepCanvasKeys}>
      <span className="card-bar-label" aria-hidden="true">{t("canvas.cards")}</span>
      {CARD_BUTTONS.map(({ word, name, title, Icon, run }) => (
        <button key={name} aria-label={name} title={title} onClick={() => run(props)}><Icon /><span>{word}</span></button>
      ))}
      <span className="card-bar-divider" role="separator" aria-orientation="vertical" />
      <button title={t("canvas.highlightHint")} onClick={props.onHighlights}>
        <HighlighterIcon /><span>{t("canvas.highlight")}</span>
      </button>
    </div>
  );
}

/**
 * "row": the title sits in Excalidraw's top row, left of the tool island; while editing, the caller renders
 * CanvasNav in Excalidraw's top-right slot (navInSlot). "stacked": screens too narrow for that; everything stacks
 * under the row on the right, as before. Notices always go under the row. The card buttons are along the bottom
 * (CanvasCardBar) and the selection's settings in Excalidraw's own panel (CardSettingsPanel), except on a phone,
 * where the settings stack here too and the card buttons open from a ＋ at the bottom right (CanvasAddMenu).
 */
export function CanvasToolbar(props: CardSettingsProps & {
  layout?: "row" | "stacked";
  spaceName: string;
  /** the owner's: the group the space sits in, shown before its name */
  groupName?: string;
  /** opens the edit dialog; given to the owner, whose title becomes the space's menu (see CanvasTitle) */
  onEditSpace?: () => void;
  onCopyLink?: () => void;
  /** back to the space list; absent for visitors, who came for this one space */
  onBack?: () => void;
  status: ReactNode;
  canEdit: boolean;
  onAddSticky(): void;
  onAddEmbed(): void;
  canShowRelations: boolean;
  /** absent for visitors, like onBack */
  onSearch?: () => void;
  /** zooms out to the whole space: in the owner's menu, and a button of its own for a visitor, who may be zoomed into a card that covers a phone */
  onShowAll?: () => void;
  /** Excalidraw's 匯出圖片 dialog: in the owner's menu, as no ☰ menu holds it any more */
  onExportImage?: () => void;
  notice: string | null;
  /** the notice reports something done, not a problem */
  noticeOk?: boolean;
  /** opens the info panel at the selected card */
  onToggleRelations(): void;
  /** the info panel: the selected card's connections, or the whole space's */
  onToggleInfo?: () => void;
  /** the caller renders CanvasNav in Excalidraw's top-right slot */
  navInSlot?: boolean;
  /** the card buttons are in Excalidraw's footer (CanvasCardBar); it has none on a phone, where they open from a ＋ */
  cardBarInFooter?: boolean;
  /** opens the highlights, to place one here or type one in */
  onHighlights?: () => void;
  /** the selection's settings are in Excalidraw's own panel (CardSettingsPanel); a phone has none, so they stay here */
  settingsInPanel?: boolean;
  /** in the panel beside what is read, whose bar names the board: the title is only its menu */
  inPanel?: boolean;
}) {
  const layout = props.layout ?? "stacked";
  const title = (
    <div className="canvas-title">
      {props.onBack && <button className="back" aria-label={t("canvas.allBoards")} title={t("canvas.allBoards")} onClick={props.onBack}>←</button>}
      <CanvasTitle spaceName={props.spaceName} groupName={props.groupName} compact={props.inPanel}
        onEdit={props.onEditSpace} onCopyLink={props.onCopyLink} onShowAll={props.onShowAll}
        more={props.onExportImage ? [{ label: t("canvas.exportImage"), run: props.onExportImage }] : []} />
      {props.status}
      {props.canShowRelations && <button className="relations-toggle" onClick={props.onToggleRelations}>{t("canvas.relations")}</button>}
    </div>
  );
  const head = (
    <div className={`canvas-head ${layout}`}>
      {title}
      {!props.navInSlot && <CanvasNav onSearch={props.onSearch} onToggleInfo={props.onToggleInfo} />}
    </div>
  );
  return (
    <>
      {layout === "row" && head}
      <div className="canvas-toolbar">
        {layout === "stacked" && head}
        {props.notice && <div className={`canvas-notice${props.noticeOk ? " ok" : ""}`} role="alert">{props.notice}</div>}
        {props.canEdit && !props.settingsInPanel && <CardSettingsRow {...props} />}
      </div>
      {props.canEdit && !props.cardBarInFooter && (
        <CanvasAddMenu onAddSticky={props.onAddSticky} onAddEmbed={props.onAddEmbed}
          onHighlights={props.onHighlights ?? (() => {})} />
      )}
    </>
  );
}
