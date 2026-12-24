import type Database from "better-sqlite3";
import { cardFullText, type ElementInput } from "@think/shared";
import { clearLinks, writeLinks } from "./links-writer";
import { clearSearch, writeSearch } from "../../search/index-writer";

/**
 * everything derived from an element's content: relation links (P5) and the search index (P6). A highlight's card
 * is not indexed: search finds its highlight instead (once, however many spaces show it); nor is a board card (白板卡):
 * search finds its space; nor an article card (文章卡): search finds its article.
 */
export function indexElement(db: Database.Database, el: Pick<ElementInput, "id" | "kind" | "text" | "data">): void {
  writeLinks(db, el);
  if (el.kind === "quote" || el.kind === "board" || el.kind === "reading") clearSearch(db, el.id);
  // a sticky note is found by its title too
  else writeSearch(db, { id: el.id, text: cardFullText(el) });
}

export function unindexElement(db: Database.Database, id: string): void {
  clearLinks(db, id);
  clearSearch(db, id);
}
