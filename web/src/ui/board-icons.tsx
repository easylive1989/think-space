/** the 14px icons of the kinds of board: a free board's, and each special kind's (白板卡, a board in an article) */
export const BoardIcon = () => (
  <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <rect x="3" y="4" width="14" height="10" rx="1.5" />
    <path d="M7 17h6M10 14v3" />
  </svg>
);
const MindIcon = () => (
  <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <rect x="7" y="8" width="6" height="4" rx="1.5" />
    <path d="M13 10c2 0 2-5 4-5M13 10c2 0 2 5 4 5M7 10c-2 0-2-5-4-5M7 10c-2 0-2 5-4 5" />
  </svg>
);
const LoopIcon = () => (
  <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M4.5 8a5.5 5.5 0 0 1 10.2-2.2M15.5 12a5.5 5.5 0 0 1-10.2 2.2" />
    <path d="M15 2.5v3.5h-3.5M5 17.5V14h3.5" />
    <path d="M8.5 10h3M10 8.5v3" />
  </svg>
);
export const KIND_ICONS = { mindmap: MindIcon, loops: LoopIcon };
