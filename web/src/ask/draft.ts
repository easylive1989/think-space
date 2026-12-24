import { deviceStorage } from "../ui/device-storage";

/** the question typed on 問 AI and not sent yet, kept on this device: leaving the page or reloading it keeps it */
const KEY = "think.askDraft";

export function readAskDraft(): string {
  try {
    return deviceStorage()?.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function keepAskDraft(text: string): void {
  try {
    if (text.trim()) deviceStorage()?.setItem(KEY, text);
    else deviceStorage()?.removeItem(KEY);
  } catch { /* a full or blocked storage only forgets */ }
}

const NAMED_KEY = "think.askDraftNamed";

/** what the unsent question names (@), kept with it */
export function readAskNamed(): { id: string; label: string }[] {
  try {
    const list = JSON.parse(deviceStorage()?.getItem(NAMED_KEY) ?? "[]") as unknown;
    return Array.isArray(list)
      ? list.filter((n): n is { id: string; label: string } => !!n && typeof n.id === "string" && typeof n.label === "string")
      : [];
  } catch {
    return [];
  }
}

export function keepAskNamed(named: readonly { id: string; label: string }[]): void {
  try {
    if (named.length) deviceStorage()?.setItem(NAMED_KEY, JSON.stringify(named));
    else deviceStorage()?.removeItem(NAMED_KEY);
  } catch { /* a full or blocked storage only forgets */ }
}
