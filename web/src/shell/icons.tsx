import { iconProps } from "../canvas/icon-props";

/** the line icons of the site's areas (the ribbon's), drawn like the canvas's (canvas/icon-props) */
const icon = (d: string) => ({ size = 22 }: { size?: number }) => <svg {...iconProps} width={size} height={size}><path d={d} /></svg>;
/** a board: its frame, a dot grid and one card on it (2026-12-16, once a sticky note) */
export const SpacesIcon = icon("M4 3.5h12a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15V5A1.5 1.5 0 0 1 4 3.5zM6 7h0M10 7h0M14 7h0M6 10.5h0M6 13.5h0M8.8 9.3h6v4.7h-6z");
/** an open book */
/** a page with its corner folded and lines of writing: 文件 (2026-11-24, once 閱讀) */
export const DocsIcon = icon("M5.5 2.5h6l4 4v10a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM11.5 2.5v4h4M7 10.5h6M7 13.5h4");
export const VideoIcon = icon("M3.5 5.5h9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM13.5 8.5l4-2.5v8l-4-2.5");
/** books standing on a shelf, one leaning */
export const BooksIcon = icon("M3 3.5h3v13H3zM7 3.5h3v13H7zM11.2 5.2l2.9-.8 3.4 12.5-2.9.8zM2 16.5h16");
/** two cards, one over the other */
/** 提議: a sheet with a tick, what waits for a yes */
export const ProposalsIcon = icon("M5.5 3.5h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1zM7.5 10.2l1.8 1.8 3.4-3.8");
export const CardsIcon = icon("M6.5 6.5h9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM3.5 13.5v-9a1 1 0 0 1 1-1h9");
export const InboxIcon = icon("M2.5 11.5 5 4h10l2.5 7.5v4a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5zM2.5 11.5h4.5l1 2h4l1-2h4.5");
export const SearchIcon = icon("M8.75 3a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM17 17l-4.2-4.2");
export const PlusIcon = icon("M10 4v12M4 10h12");
export const CloseIcon = icon("m5 5 10 10M15 5 5 15");
/** a head and shoulders */
export const AccountIcon = icon("M10 3.5a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 0 0 0-6.5zM3.5 17c.8-3 3.3-4.5 6.5-4.5s5.7 1.5 6.5 4.5");
/** a cloud: where the changes are kept (SyncLight) */
export const CloudIcon = icon("M6 15.5h8.5a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 5.2 9.1 3.2 3.2 0 0 0 6 15.5z");
/** a cog with eight teeth */
export const SettingsIcon = icon("M15.28 8.13L16.99 8.29L16.99 11.71L15.28 11.87L15.05 12.41L16.16 13.74L13.74 16.16L12.41 15.05L11.87 15.28L11.71 16.99L8.29 16.99L8.13 15.28L7.59 15.05L6.26 16.16L3.84 13.74L4.95 12.41L4.72 11.87L3.01 11.71L3.01 8.29L4.72 8.13L4.95 7.59L3.84 6.26L6.26 3.84L7.59 4.95L8.13 4.72L8.29 3.01L11.71 3.01L11.87 4.72L12.41 4.95L13.74 3.84L16.16 6.26L15.05 7.59zM10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z");
/** 設定's parts (SettingsPage) */
export const TextSizeIcon = icon("M3 16 7 4l4 12M4.5 12h5M12.5 16l2.5-7 2.5 7M13.3 14h3.4");
/** AI's star sprite in line (ai/SparkleIcon's, at the ribbon's sizes) */
export const SparkleIcon = ({ size = 22 }: { size?: number }) => (
  <svg {...iconProps} width={size} height={size}>
    <path d="M10 2.5Q13 7.4 17.5 10 13 12.6 10 17.5 7 12.6 2.5 10 7 7.4 10 2.5Z" />
    <circle cx="8.6" cy="9.7" r="0.55" fill="currentColor" />
    <circle cx="11.4" cy="9.7" r="0.55" fill="currentColor" />
    <path d="M9.1 11.5Q10 12.3 10.9 11.5" />
  </svg>
);
export const MicIcon = icon("M10 2.5a2.5 2.5 0 0 0-2.5 2.5v5a2.5 2.5 0 0 0 5 0V5A2.5 2.5 0 0 0 10 2.5zM5 9.5a5 5 0 0 0 10 0M10 14.5V17.5");
export const PlugIcon = icon("M7 2.5v4M13 2.5v4M5 6.5h10v3a5 5 0 0 1-10 0zM10 14.5v3");
export const ChevronIcon = icon("M7.5 4.5 13 10l-5.5 5.5");
export const BackIcon = icon("M12.5 4.5 7 10l5.5 5.5");
/** 垃圾桶: a can with a lid */
export const TrashIcon = icon("M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l.9 10.6a1 1 0 0 0 1 .9h6.2a1 1 0 0 0 1-.9L15 5.5M8.5 8.5v5.5M11.5 8.5v5.5");
/** ⋯ for a row's more actions */
export const DotsIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4.5" cy="10" r="1.5" /><circle cx="10" cy="10" r="1.5" /><circle cx="15.5" cy="10" r="1.5" /></svg>
);
