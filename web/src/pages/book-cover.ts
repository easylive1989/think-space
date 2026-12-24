export interface BookCover { background: string; color: string }

/** cover colours for the bookshelf; text colours pass 4.5:1 (3:1 for the large serif titles on the red and green) */
export const BOOK_COVERS: readonly BookCover[] = [
  { background: "#2557d6", color: "#ffffff" },
  { background: "#f2d65c", color: "#1f2a44" },
  { background: "#1f2a44", color: "#ffffff" },
  { background: "#e9e1cf", color: "#1f2a44" },
  { background: "#9fb8e8", color: "#1f2a44" },
  { background: "#c9533f", color: "#ffffff" },
  { background: "#3c6e5a", color: "#ffffff" },
  { background: "#fde047", color: "#1f2a44" },
];

/** a space keeps its cover: the colour comes from its id, not its place in the list */
export function coverFor(id: string): BookCover {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return BOOK_COVERS[Math.abs(h) % BOOK_COVERS.length]!;
}

/** a cover image is shown at bookshelf size, so the small variant is enough */
export const coverUrl = (fileId: string) => `/api/files/${encodeURIComponent(fileId)}/thumb`;
