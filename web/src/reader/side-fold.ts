/**
 * Whether the reading area's right column (被提到、提到、畫線、大綱) is folded away on a wide screen, for more room to
 * read: one choice on this device, for every article (localStorage). It is shown until folded. Narrower screens have
 * the column as a drawer, closed until asked for, so this does not touch them.
 */
const KEY = "think.reader.sideFolded";

export function sideFolded(storage: Pick<Storage, "getItem"> | null): boolean {
  try {
    return storage?.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberSideFolded(storage: Pick<Storage, "setItem" | "removeItem"> | null, folded: boolean): void {
  try {
    if (folded) storage?.setItem(KEY, "1");
    else storage?.removeItem(KEY);
  } catch {
    // a private window: kept for this visit only
  }
}
