import type { LibraryPersistenceAdapter } from "@excalidraw/excalidraw/data/library";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import { isHeldType } from "@think/shared";
import { api } from "../api/client";

interface LibraryClient {
  getLibrary(): Promise<{ items: unknown[]; version: number }>;
  saveLibrary(items: unknown[], base: number): Promise<{ items: unknown[]; version: number }>;
}

/** the items a canvas can take: none with an element it does not hold (a frame that loads a web page by itself) */
const held = (items: unknown[]) => items.filter((item) =>
  ((item as { elements?: { type?: unknown }[] }).elements ?? []).every((el) => isHeldType(el.type)));

/**
 * Where Excalidraw keeps the owner's library: on the server, one for every space and device. Excalidraw reads it
 * again before each save and applies only that change to it, so what another device added stays; a save is sent on
 * the version last read, and one that another device got in before fails (Excalidraw says the library was not saved).
 */
export function createLibraryAdapter(client: LibraryClient = api): LibraryPersistenceAdapter {
  let version = 0;
  return {
    async load() {
      const library = await client.getLibrary();
      version = library.version;
      return { libraryItems: held(library.items) as LibraryItems };
    },
    async save({ libraryItems }) {
      version = (await client.saveLibrary(held(libraryItems as unknown[]), version)).version;
    },
  };
}

/** where libraries.excalidraw.com sends 「Add to Excalidraw」: the space itself, also when it is open in a panel */
export const libraryReturnUrl = (origin: string, spaceId: string) => `${origin}/s/${encodeURIComponent(spaceId)}`;
