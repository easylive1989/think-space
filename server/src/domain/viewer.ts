/**
 * Who may see what. The `//@` lines are its spec, proved in viewer.proof.lean (docs/pdd-kit.md): plain functions, as
 * LemmaScript does not promise to translate an arrow in a const faithfully.
 */

/** who is asking: the owner (signed in, or with the API token) or a visitor */
export type Viewer = "owner" | "visitor";

// Whoever is signed in is the owner, and everyone else is a visitor.
//@ ensures \result === "owner" <==> owner
export function viewerOf(owner: boolean): Viewer {
  return owner ? "owner" : "visitor";
}

/** spaces are the owner's alone: to a visitor every space is indistinguishable from a missing one */
// The owner sees a space, and a visitor never does.
//@ ensures \result === (viewer === "owner")
export function canSeeSpace(viewer: Viewer): boolean {
  return viewer === "owner";
}

/** the reading area (folders, articles) is the owner's alone: to a visitor every article is like a missing one */
// The owner sees an article, and a visitor never does.
//@ ensures \result === (viewer === "owner")
export function canSeeArticle(viewer: Viewer): boolean {
  return viewer === "owner";
}

/** the 書庫 is the owner's alone; to a visitor a book does not exist */
// The owner sees a book, and a visitor never does.
//@ ensures \result === (viewer === "owner")
export function canSeeEbook(viewer: Viewer): boolean {
  return viewer === "owner";
}

/** highlights (畫線) are the owner's alone: to a visitor one does not exist */
// The owner sees a highlight, and a visitor never does.
//@ ensures \result === (viewer === "owner")
export function canSeeHighlight(viewer: Viewer): boolean {
  return viewer === "owner";
}
