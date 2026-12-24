import { useSyncExternalStore } from "react";
import type { WaitingProposal } from "@think/shared";
import { api } from "../api/client";

/**
 * What waits for the owner's yes (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 8): the proposals of
 * AI 生成, the Claude connector and the CLI on every article and board, as last read; null before the first read
 */
let waiting: WaitingProposal[] | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
let asked = 0;

/** reads them again (a page calls this once one was applied or let go); a failed read keeps the last ones */
export function refreshProposals() {
  // the trial has no AI and no connector: nothing is proposed there
  if (__TRIAL__) return;
  const seq = ++asked;
  api.waitingProposals().then((list) => {
    if (seq !== asked) return;
    waiting = list;
    for (const l of listeners) l();
  }, () => {});
}

export function useProposals(): WaitingProposal[] | null {
  return useSyncExternalStore(subscribe, () => waiting);
}

/** how often the ribbon asks while the tab is looked at: the connector proposes while the owner is elsewhere */
export const PROPOSALS_EVERY_MS = 60_000;
