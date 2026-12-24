import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createElementQueue, type ElementQueue, type QueueAdapter, type QueueOptions } from "../save/element-queue";
import { cardData, toInput } from "./element-mapping";
import { t } from "../i18n";

export type { SaveQueueState } from "../save/element-queue";
export type SaveQueue = ElementQueue<ExcalidrawElement>;

const excalidraw: QueueAdapter<ExcalidrawElement> = {
  id: (el) => el.id,
  version: (el) => el.version,
  deleted: (el) => el.isDeleted,
  ready(el) {
    // an image is saved once its upload has given it a file id; the server refuses it before that
    if (el.type === "image" && !(el as { fileId?: string | null }).fileId) return false;
    // an embeddable drawn with Excalidraw's tool has no link until one is typed; one with a link the canvas cannot
    // show is still saved (as a shape), so its position and link are never silently dropped
    if (el.type === "embeddable" && !(el as { link?: string | null }).link) return false;
    return true;
  },
  toInput,
  name(el) {
    const label = cardData(el)?.text.split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 20);
    return label ? t("canvas.cardNamed", { label }) : undefined;
  },
};

/** a free board's elements, saved as Excalidraw changes them */
export function createSaveQueue(opts: Omit<QueueOptions<ExcalidrawElement>, "adapter">): SaveQueue {
  return createElementQueue({ ...opts, adapter: excalidraw });
}
