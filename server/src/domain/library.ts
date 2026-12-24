import type { LibraryRecord } from "@think/shared";

/**
 * The Library aggregate: the owner's Excalidraw library, one for the whole site. Its items are kept as Excalidraw
 * hands them over (what is in an item's elements is Excalidraw's business); it is written whole, on the version it
 * was read at, so one device cannot quietly undo another's. The owner's alone.
 */
export type Library = LibraryRecord;

/** the most the library may hold (once what one file attached in Notion could hold, with room to spare) */
export const LIBRARY_MAX_BYTES = 5_000_000;

export const emptyLibrary = (): Library => ({ items: [], version: 0, updatedAt: 0 });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** an array of items, each with a string id and an array of elements (objects) */
export const isLibraryItems = (items: unknown): items is unknown[] =>
  Array.isArray(items) && items.every((item) =>
    isObject(item) && typeof item.id === "string" && Array.isArray(item.elements) && item.elements.every(isObject));

export function saveLibrary(
  current: Library, items: unknown[], base: number, now: number,
): { ok: true; library: Library } | { ok: false; current: Library } {
  if (base !== current.version) return { ok: false, current };
  return { ok: true, library: { items, version: current.version + 1, updatedAt: now } };
}
