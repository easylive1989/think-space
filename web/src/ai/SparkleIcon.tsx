import { iconProps } from "../canvas/icon-props";

/** AI's star sprite (2026-12-10) in line: AI 生成 (a free board's card bar and ＋ menu, the diagrams' tools), AI 簡介 */
export const SparkleIcon = () => (
  <svg {...iconProps}>
    <path d="M10 2.5Q13 7.4 17.5 10 13 12.6 10 17.5 7 12.6 2.5 10 7 7.4 10 2.5Z" />
    <circle cx="8.6" cy="9.7" r="0.55" fill="currentColor" />
    <circle cx="11.4" cy="9.7" r="0.55" fill="currentColor" />
    <path d="M9.1 11.5Q10 12.3 10.9 11.5" />
  </svg>
);
