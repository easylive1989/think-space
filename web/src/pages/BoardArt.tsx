import type { SpaceKind } from "@think/shared";
import { boardNotes } from "./board-thumb";

/** a mind map's thumbnail: a centre and four coloured branches, a picture of the kind (not of what is on it) */
function MindMapArt() {
  return (
    <svg className="board-art" viewBox="0 0 160 100" preserveAspectRatio="xMidYMid meet" fill="none" strokeWidth="2" aria-hidden="true">
      <rect x="62" y="43" width="36" height="14" rx="4" fill="var(--fg)" stroke="none" />
      <path d="M98 50c10 0 10-22 20-22M98 50c10 0 10 22 20 22" stroke="var(--folder-blue)" />
      <path d="M62 50c-10 0-10-22-20-22M62 50c-10 0-10 22-20 22" stroke="var(--folder-orange)" />
      <rect x="118" y="22" width="22" height="12" rx="3" fill="var(--folder-blue-soft)" stroke="var(--folder-blue)" strokeWidth="1.5" />
      <rect x="118" y="66" width="22" height="12" rx="3" fill="var(--folder-green-soft)" stroke="var(--folder-green)" strokeWidth="1.5" />
      <rect x="20" y="22" width="22" height="12" rx="3" fill="var(--folder-orange-soft)" stroke="var(--folder-orange)" strokeWidth="1.5" />
      <rect x="20" y="66" width="22" height="12" rx="3" fill="var(--folder-purple-soft)" stroke="var(--folder-purple)" strokeWidth="1.5" />
    </svg>
  );
}

/** a causal loop diagram's thumbnail: two loops sharing a variable, words round each, a + or − by each head, R and B */
function LoopDiagramArt() {
  return (
    <svg className="board-art" viewBox="0 0 160 100" preserveAspectRatio="xMidYMid meet" fill="none" strokeWidth="1.5" aria-hidden="true">
      <path d="M44 22c16-8 30-6 36 6M84 44c-4 18-20 30-38 26M38 66c-14-8-16-26-6-38" stroke="var(--gray-500)" />
      <path d="M92 30c18-10 40 0 40 18M128 62c-8 14-28 16-40 2" stroke="var(--gray-500)" />
      <rect x="22" y="14" width="26" height="9" rx="3" fill="var(--gray-200)" stroke="none" />
      <rect x="70" y="32" width="26" height="9" rx="3" fill="var(--note-yellow)" stroke="none" />
      <rect x="24" y="66" width="26" height="9" rx="3" fill="var(--gray-200)" stroke="none" />
      <rect x="122" y="48" width="26" height="9" rx="3" fill="var(--note-blue)" stroke="none" />
      <circle cx="50" cy="44" r="9" stroke="var(--ok)" strokeWidth="2" strokeDasharray="44 13" />
      <circle cx="110" cy="48" r="9" stroke="var(--warn)" strokeWidth="2" strokeDasharray="44 13" />
      <path d="M47 44h6M50 41v6" stroke="var(--ok)" strokeWidth="2" />
      <path d="M107 48h6" stroke="var(--warn)" strokeWidth="2" />
    </svg>
  );
}

/**
 * What a board without a cover shows in its thumbnail (inside `.board-thumb`): a free board a few sticky notes from
 * its id, any other kind the picture of that kind
 */
export function BoardArt({ id, kind }: { id: string; kind?: SpaceKind }) {
  if (kind === "mindmap") return <MindMapArt />;
  if (kind === "loops") return <LoopDiagramArt />;
  return (
    <>
      {boardNotes(id).map((n, i) => (
        <span key={i} className="board-note" aria-hidden="true"
          style={{ left: `${n.left}%`, top: `${n.top}%`, width: `${n.width}%`, height: `${n.height}%`, background: n.color }} />
      ))}
    </>
  );
}
