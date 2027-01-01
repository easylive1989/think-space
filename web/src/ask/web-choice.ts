import type { AgentJob } from "@think/shared";
import { deviceStorage } from "../ui/device-storage";

/**
 * 搜尋網路 of each conversation (docs/adr/0146-web-search-per-conversation.md): as its last message was sent, unless the
 * globe was pressed since; that press is kept here, on this device, until the next message says it
 */
export type WebChoices = Readonly<Record<string, boolean>>;
const KEY = "think.askWeb";
/** presses kept at most, the oldest go first */
const MAX = 100;

export function readWebChoices(): WebChoices {
  try {
    const kept = JSON.parse(deviceStorage()?.getItem(KEY) ?? "{}") as unknown;
    if (!kept || typeof kept !== "object" || Array.isArray(kept)) return {};
    return Object.fromEntries(Object.entries(kept).filter(([, on]) => typeof on === "boolean"));
  } catch {
    return {};
  }
}

/** keeps a conversation's press (undefined: its last message says it); what is kept now */
export function keepWebChoice(threadId: string, on: boolean | undefined): WebChoices {
  const { [threadId]: _, ...rest } = readWebChoices();
  const next = Object.fromEntries([...Object.entries(rest), ...(on === undefined ? [] : [[threadId, on] as const])].slice(-MAX));
  try {
    if (Object.keys(next).length) deviceStorage()?.setItem(KEY, JSON.stringify(next));
    else deviceStorage()?.removeItem(KEY);
  } catch { /* a full or blocked storage only forgets */ }
  return next;
}

/** whether the conversation's last message was sent with it on (one proposed from outside is not the owner's) */
export const lastSentWeb = (jobs: readonly AgentJob[], threadId: string): boolean =>
  jobs.filter((j) => j.threadId === threadId && !j.source).at(-1)?.webSearch === true;
