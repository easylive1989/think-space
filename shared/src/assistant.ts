/** the pictures the owner attaches to an AI 生成 message, made small by the browser, and how much of a thread goes along */

/** an image sent with a message, already made small by the browser */
export const ASSISTANT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type AssistantImageType = (typeof ASSISTANT_IMAGE_TYPES)[number];
export interface AssistantImage { mediaType: AssistantImageType; base64: string }
/** at most this many images in one message */
export const ASSISTANT_MAX_IMAGES = 5;
/** the browser makes each image's long edge at most this */
export const ASSISTANT_IMAGE_EDGE = 1568;
/** at most this many earlier turns go with a message */
export const ASSISTANT_MAX_TURNS = 20;
