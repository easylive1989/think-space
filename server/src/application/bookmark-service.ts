import { BOOKMARK_DESCRIPTION_MAX, BOOKMARK_TITLE_MAX, bookmarkAddress, type Bookmark } from "@think/shared";
import { ImportError } from "./page-reader";

/** what a page says of itself for sharing: its title, description and picture's address */
export interface PagePreview {
  title: string;
  description: string;
  /** http(s) */
  imageUrl?: string;
}

/** reads pages and pictures off the internet, guarded as saving an address is (safe-fetch.ts); throws ImportError */
export interface BookmarkReader {
  read(url: string): Promise<PagePreview>;
  picture(url: string): Promise<Uint8Array>;
}

/** keeps a picture as the site's own file: its id, or null when it is not kept (the account's disk is full) */
export type SavePicture = (bytes: Uint8Array) => Promise<string | null>;

const oneLine = (s: string, max: number) => [...s.replace(/\s+/g, " ").trim()].slice(0, max).join("").trim();

/**
 * 文章的書籤 (2026-11-22): what a bookmark of an address shows, read once when the owner puts it in an article. The
 * picture is kept on the site, so a visitor's browser never fetches anything from the page's site. A page that cannot
 * be read is a bookmark of its address alone; a picture that cannot be fetched or kept is left out. Writes no article:
 * the bookmark goes into the editor, saved with what is typed.
 */
export function createBookmarkService(deps: { reader: BookmarkReader }) {
  return {
    async look(typed: string, savePicture: SavePicture): Promise<Bookmark> {
      const url = bookmarkAddress(typed);
      if (!url) throw new ImportError("invalid_url");
      let page: PagePreview;
      try {
        page = await deps.reader.read(url);
      } catch (err) {
        if (err instanceof ImportError) return { url, title: "", description: "" };
        throw err;
      }
      const bookmark: Bookmark = {
        url, title: oneLine(page.title, BOOKMARK_TITLE_MAX), description: oneLine(page.description, BOOKMARK_DESCRIPTION_MAX),
      };
      if (page.imageUrl) {
        try {
          const image = await savePicture(await deps.reader.picture(page.imageUrl));
          if (image) bookmark.image = image;
        } catch {
          // not a picture, too big, gone: the bookmark goes without one
        }
      }
      return bookmark;
    },
  };
}

export type BookmarkService = ReturnType<typeof createBookmarkService>;
