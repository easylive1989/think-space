import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { boardOf } from "./element-mapping";

/**
 * A board card (白板卡) of this very space, brought in by a paste or from the library, is left out of the scene before
 * it is ever saved: the server refuses one (it could only open the space it is in). null when there is none.
 */
export function withoutBoardsOfItself(scene: readonly ExcalidrawElement[], spaceId: string): ExcalidrawElement[] | null {
  // (run on every change of the canvas: most have none, found without a new scene)
  const ofItself = (el: ExcalidrawElement) => !el.isDeleted && boardOf(el) === spaceId;
  return scene.some(ofItself) ? scene.filter((el) => !ofItself(el)) : null;
}
