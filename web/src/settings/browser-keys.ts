import { useEffect, useState } from "react";
import type { KeyOwner, RequestKeys } from "@think/shared";

/**
 * This browser's AI keys for the pages that use them (docs/superpowers/specs/2026-11-18-browser-ai-keys-design.md).
 * The vault itself is loaded only when one of these is called: on the settings page, when AI 生成's panel opens, and as
 * a job is sent. Nothing here is on the canvas's or a visitor's path.
 */
const vault = () => import("./ai-key-vault");

/** every key this browser has; none when it cannot keep any */
export async function browserKeys(): Promise<RequestKeys> {
  try {
    return await (await vault()).getKeys();
  } catch {
    return {};
  }
}

/** of these keys, the ones this browser does not have */
export async function missingKeys(owners: readonly KeyOwner[]): Promise<KeyOwner[]> {
  const keys = await browserKeys();
  return owners.filter((o) => !keys[o]);
}

export interface KeyHints {
  /** false where this browser cannot keep a key (a private window) */
  available: boolean;
  /** each key this browser has, by its start and last four characters */
  hints: Partial<Record<KeyOwner, string>>;
}

/** the settings page's view of the vault, read again whenever a key is saved or removed on this page; null while loading */
export function useKeyHints(): KeyHints | null {
  const [state, setState] = useState<KeyHints | null>(null);
  useEffect(() => {
    let live = true;
    let stop = () => {};
    vault().then(async (v) => {
      if (!live) return;
      const read = async () => {
        const [available, hints] = await Promise.all([v.vaultAvailable(), v.hints()]);
        if (live) setState({ available, hints });
      };
      stop = v.onKeysChange(() => { void read(); });
      await read();
    }).catch(() => { if (live) setState({ available: false, hints: {} }); });
    return () => { live = false; stop(); };
  }, []);
  return state;
}

/** keeps a key the server just tried, or forgets one */
export const keepKey = async (owner: KeyOwner, key: string) => (await vault()).setKey(owner, key);
export const forgetKey = async (owner: KeyOwner) => (await vault()).removeKey(owner);
