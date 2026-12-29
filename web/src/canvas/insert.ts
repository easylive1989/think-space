import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

/** the point of the board in the middle of the screen */
export function centerOf(excalidraw: Pick<ExcalidrawImperativeAPI, "getAppState">): { x: number; y: number } {
  const s = excalidraw.getAppState();
  return { x: s.width / 2 / s.zoom.value - s.scrollX, y: s.height / 2 / s.zoom.value - s.scrollY };
}

/** something new made in the middle of the screen, a step of its own for 復原; selected unless it is to be typed in */
export function insertAtCenter(
  excalidraw: ExcalidrawImperativeAPI, make: (center: { x: number; y: number }) => ExcalidrawElement, select = true,
): ExcalidrawElement {
  const created = make(centerOf(excalidraw));
  excalidraw.updateScene({
    elements: [...excalidraw.getSceneElementsIncludingDeleted(), created],
    ...(select ? { appState: { selectedElementIds: { [created.id]: true } } } : {}),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return created;
}

/** a new title for an embed or a picture */
export function retitle(excalidraw: ExcalidrawImperativeAPI, id: string, title: string): void {
  excalidraw.updateScene({
    elements: excalidraw.getSceneElementsIncludingDeleted().map((el) =>
      el.id === id ? newElementWith(el, { customData: { ...el.customData, title } }) : el),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}
