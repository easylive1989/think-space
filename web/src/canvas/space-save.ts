import type { SpaceRecord } from "@think/shared";
import type { RevisionWatch } from "./revision-watch";

/**
 * Writes a change to the space itself (the edit dialog) from its open canvas, so the revision watch takes it as this
 * tab's own: the answer is the space, not its revision, but the server moves the revision exactly when it moves
 * updatedAt (a new name, visibility or cover; a new group alone moves neither).
 */
export async function saveSpaceChange(
  watch: Pick<RevisionWatch, "ownSaveStarted" | "noteOwnBump" | "ownSaveFailed">,
  before: SpaceRecord,
  write: () => Promise<SpaceRecord>,
): Promise<SpaceRecord> {
  watch.ownSaveStarted();
  let saved: SpaceRecord;
  try {
    saved = await write();
  } catch (err) {
    watch.ownSaveFailed();
    throw err;
  }
  // nothing moved: forgotten like a save that wrote nothing
  if (saved.updatedAt !== before.updatedAt) watch.noteOwnBump();
  else watch.ownSaveFailed();
  return saved;
}
