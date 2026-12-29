import type { FolderIconName } from "@think/shared";
import { iconProps } from "../canvas/icon-props";

/** the reader's line icons, drawn like the canvas's (canvas/icon-props) */
const Icon = ({ size = 16, d }: { size?: number; d: string }) => (
  <svg {...iconProps} width={size} height={size}><path d={d} /></svg>
);

const FOLDER_PATH = "M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.6l1.8 2h6.6a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z";
export const FolderIcon = () => <Icon d={FOLDER_PATH} />;
/** a page with its corner folded */
export const NoteIcon = () => <Icon d="M5 2.5h6.5l3.5 3.5v10a1.5 1.5 0 0 1-1.5 1.5h-8.5A1.5 1.5 0 0 1 3.5 16V4A1.5 1.5 0 0 1 5 2.5zM11.5 2.5V6h3.5M6.5 10h7M6.5 13h5" />;
/** a page with a band across it: a PDF uploaded to 文件 */
export const PdfIcon = () => <Icon d="M6 2.5h5.5l3.5 3.5v10a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 16v-2M4.5 9V4A1.5 1.5 0 0 1 6 2.5M11.5 2.5V6H15M2.5 9h9v5h-9z" />;
/** a globe: an article saved from a web page */
export const WebIcon = () => <Icon d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM2.5 10h15M10 2.5c2 2.1 3 4.6 3 7.5s-1 5.4-3 7.5c-2-2.1-3-4.6-3-7.5s1-5.4 3-7.5z" />;
/** a circling arrow: fetch again */
export const ReloadIcon = () => <Icon d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9M14.5 3v3.5H11" />;
export const SortIcon = () => <Icon d="M6 4v12M3.5 13.5 6 16l2.5-2.5M11 5.5h6M11 10h4.5M11 14.5h3" />;
/** 文 and A: translate (a phone's inbox bar) */
export const TranslateIcon = ({ size = 20 }: { size?: number }) => <Icon size={size} d="M3 4.5h8M7 3v1.5M9.5 4.5c-.9 3.4-3.4 6-6.5 7M5 7.5c1.3 1.8 3 3.1 5 4M11 17l3.5-8.5L18 17M12.2 14.2h4.6" />;
/** a sound wave over lines of text: make a transcript (a phone's inbox bar) */
export const TranscriptIcon = () => <Icon size={20} d="M3 6v2M6 4v6M9 2.5v9M12 4.5v5M15 3.5v7M17.5 6v2M3 14.5h14M3 17.5h9" />;
/**
 * a ring filled as far as there is time left (`left` of `total`): how long an inbox card has before it leaves;
 * its colours are the stylesheet's (.days-ring)
 */
export const DaysRing = ({ left, total }: { left: number; total: number }) => {
  const r = 7, round = 2 * Math.PI * r;
  const filled = round * Math.min(1, Math.max(0, left / total));
  return (
    <svg className="days-ring" width={16} height={16} viewBox="0 0 20 20" aria-hidden="true">
      <circle className="days-ring-track" cx="10" cy="10" r={r} />
      {filled > 0 && <circle className="days-ring-bar" cx="10" cy="10" r={r} strokeDasharray={`${filled.toFixed(2)} ${round.toFixed(2)}`} />}
    </svg>
  );
};
/** a cross: skip (a phone's inbox bar) */
/** as wide as 翻譯's and AI 簡介's icons beside it on a phone's bar */
export const SkipIcon = () => <Icon size={20} d="m4 4 12 12M16 4 4 16" />;
export const PlusIcon = () => <Icon d="M10 4.5v11M4.5 10h11" />;
export const MoreIcon = () => (
  <svg {...iconProps} width={18} height={18} fill="currentColor" stroke="none">
    <circle cx="4.5" cy="10" r="1.4" /><circle cx="10" cy="10" r="1.4" /><circle cx="15.5" cy="10" r="1.4" />
  </svg>
);
/** points right when closed, down when open */
export const Chevron = ({ open }: { open: boolean }) => <Icon size={12} d={open ? "m5 7.5 5 5 5-5" : "m7.5 5 5 5-5 5"} />;
/** a panel with an arrow out to the right: fold the side column (or the space beside) away */
export const FoldIcon = () => <Icon d="M3.5 4.5h13v11h-13zM12.5 4.5v11M6.5 8l2 2-2 2" />;
/** a panel with an arrow out to the left: hide the tree */
export const FoldLeftIcon = () => <Icon d="M3.5 4.5h13v11h-13zM7.5 4.5v11M13.5 8l-2 2 2 2" />;
/** a window with its left column: the tree */
export const TreeIcon = () => <Icon size={18} d="M3.5 4.5h13v11h-13zM8 4.5v11" />;
/** a window with its right column and a few lines in it: 被提到、畫線與大綱 */
export const SideIcon = () => <Icon size={18} d="M3.5 4.5h13v11h-13zM12 4.5v11M14 7.5h.5M14 10h.5" />;
/** a board on its stand, a note on it: the space beside */
export const BoardIcon = ({ size = 18 }: { size?: number }) => <Icon size={size} d="M2.5 3.5h15v10h-15zM10 13.5v3M7 16.5h6M6 7h3v3H6z" />;
export const ExternalIcon = ({ size = 12 }: { size?: number }) => <Icon size={size} d="M8 4.5H5A1.5 1.5 0 0 0 3.5 6v9A1.5 1.5 0 0 0 5 16.5h9a1.5 1.5 0 0 0 1.5-1.5v-3M11 3.5h5.5V9M16.5 3.5 9 11" />;

/** the icons a folder may show instead of the usual folder (shared FOLDER_ICONS) */
const FOLDER_ICON_PATHS: Record<FolderIconName, string> = {
  book: "M10 5.5C8.5 4.5 6 4 3 4.2v11c3-.2 5.5.3 7 1.3 1.5-1 4-1.5 7-1.3v-11c-3-.2-5.5.3-7 1.3zM10 5.5v11",
  note: "M5 2.5h6.5l3.5 3.5v10a1.5 1.5 0 0 1-1.5 1.5h-8.5A1.5 1.5 0 0 1 3.5 16V4A1.5 1.5 0 0 1 5 2.5zM11.5 2.5V6h3.5M6.5 10h7M6.5 13h5",
  code: "M7 6l-4 4 4 4M13 6l4 4-4 4M11 4.5l-2 11",
  bulb: "M7.5 14.5h5M8 17h4M10 2.5a5 5 0 0 0-3 9c.6.5 1 1.2 1 2v1h4v-1c0-.8.4-1.5 1-2a5 5 0 0 0-3-9z",
  star: "M10 2.8l2.2 4.6 5 .6-3.7 3.5 1 5-4.5-2.5-4.5 2.5 1-5L2.8 8l5-.6z",
  flag: "M4.5 17.5v-15M4.5 3.5h10l-2 3.5 2 3.5h-10",
  tag: "M3 3h6.5l7.5 7.5-6.5 6.5L3 9.5zM6.8 6.8h.4",
  globe: "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM2.5 10h15M10 2.5c2 2.1 3 4.6 3 7.5s-1 5.4-3 7.5c-2-2.1-3-4.6-3-7.5s1-5.4 3-7.5z",
  music: "M8 15V4.5l9-2V13M8 15a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM17 13a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
  video: "M3 5.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM14 8.5l4-2.5v8l-4-2.5",
  image: "M4 3.5h12a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1zM3 13.5l4-4 3 3 2-2 5 5M12.3 7.5h.4",
  briefcase: "M3.5 6.5h13a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM7 6.5V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1.5M2.5 11h15",
  cap: "M10 4l8 4-8 4-8-4zM5 9.5v4c1.5 1.3 3.2 2 5 2s3.5-.7 5-2v-4M18 8v4.5",
  heart: "M10 16.5S3 12.5 3 7.5A3.5 3.5 0 0 1 10 6a3.5 3.5 0 0 1 7 1.5c0 5-7 9-7 9z",
  archive: "M2.5 4h15v3.5h-15zM3.5 7.5v8a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-8M8 10.5h4",
};

/** a folder's icon: the usual folder, or the one it was given */
export const FolderLook = ({ icon, size }: { icon?: FolderIconName; size?: number }) =>
  icon ? <Icon size={size} d={FOLDER_ICON_PATHS[icon]} /> : <Icon size={size} d={FOLDER_PATH} />;
