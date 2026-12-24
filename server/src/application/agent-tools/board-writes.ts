import { z } from "zod";
import { DraftError, showsChange, type ElementInput, type ElementRecord, type SaveBatch } from "@think/shared";
import { DomainError } from "../../domain/errors";
import type { AgentChangeRecord } from "../../domain/repositories";
import type { AgentContext } from "../agent-job-service";
import type { ToolOutcome } from "../agent-loop";
import type { CanvasService } from "../canvas-service";
import type { UnitOfWork } from "../unit-of-work";

/**
 * Writing a board for AI 生成 (a free board, space-agent.ts; a mind map, mind-agent.ts…): each write goes into the
 * board's proposal, checked as one atomic save with each element's base that is taken back; the owner's 套用 writes
 * it, and what was there before is kept to undo it.
 */

export interface BoardDeps { uow: UnitOfWork; canvas: Pick<CanvasService, "open" | "save"> }

/** what a board write keeps to undo it: each element written as it was (null: added) and its version after */
export interface BoardSnapshot { elements: Record<string, ElementInput | null>; after: Record<string, number> }

/** what a write made: its save, what the tool answers (given the versions and revision after), and its summary */
export type BoardWrite = { error: string } | { batch: SaveBatch; answer: (versions: Record<string, number>, revision: number) => unknown; summary: string };

/** a board's words in the tools' answers */
export interface BoardWords { failed: string; conflict: (n: number) => string; changed: string; gone: string }

export const json = (value: unknown) => JSON.stringify(value);
/** a zod schema as the tool's JSON Schema (without $schema, which the providers do not need) */
export const schemaOf = (s: z.ZodType) => {
  const { $schema: _, ...rest } = z.toJSONSchema(s) as Record<string, unknown>;
  return rest;
};
export const why = (err: z.ZodError) => z.prettifyError(err).slice(0, 2000);
export const fail = (content: string, summary: string): ToolOutcome => ({ content, isError: true, summary });
const inputOf = (r: ElementRecord): ElementInput => ({ id: r.id, kind: r.kind, text: r.text, data: r.data });

export function opened(deps: BoardDeps, spaceId: string) {
  const o = deps.canvas.open("owner", spaceId);
  if (!o) throw new DomainError("space_not_found");
  return o;
}

/**
 * What AI 生成 proposes for a board (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 3): nothing is
 * written until the owner applies it. `batches` are the agent's writes in order, replayed (and rolled back) to see the
 * board as proposed; `before` and `after` are each element they touch as the board has it and as it would be (null:
 * not there); `versions` each one's version on the board when it was first touched (0: new).
 */
export interface BoardProposal {
  batches: SaveBatch[];
  before: Record<string, ElementInput | null>;
  after: Record<string, ElementInput | null>;
  versions: Record<string, number>;
}

const ROLLBACK = Symbol("rollback");
/** runs the work and takes back every write it made: what it returns is all that is left of it */
function dry<T>(uow: UnitOfWork, work: () => T): T {
  let out: { value: T } | undefined;
  try {
    uow.run(() => { out = { value: work() }; throw ROLLBACK; });
  } catch (err) {
    if (err !== ROLLBACK) throw err;
  }
  return out!.value;
}

/** writes a proposal's batches one after another; false when one no longer fits the board (changed since) */
function replay(deps: BoardDeps, spaceId: string, proposal: BoardProposal): boolean {
  try {
    return proposal.batches.every((batch) => deps.canvas.save(spaceId, { ...batch, atomic: true }).conflicts.length === 0);
  } catch (err) {
    if (err instanceof DomainError && err.code !== "space_not_found") return false;
    throw err;
  }
}

/**
 * Looks at the board as proposed: the proposal that waits is written, `work` sees the board (and may write more), and
 * all of it is taken back. A proposal the board outran (an element it touches was changed since) is marked so, and the
 * board is seen as it is.
 */
function onProposed<T>(deps: BoardDeps, spaceId: string, context: AgentContext, work: (o: ReturnType<typeof opened>) => T): T {
  const waits = context.proposals.pending()?.content as BoardProposal | undefined;
  if (waits) {
    const seen = dry(deps.uow, () => (replay(deps, spaceId, waits) ? { out: work(opened(deps, spaceId)) } : null));
    if (seen) return seen.out;
    context.proposals.outdate();
  }
  return dry(deps.uow, () => work(opened(deps, spaceId)));
}

/** the board as proposed (the board itself when nothing waits); undefined when the board is gone */
export function proposedBoard(deps: BoardDeps, spaceId: string, context: AgentContext): ReturnType<typeof opened> | undefined {
  try {
    return onProposed(deps, spaceId, context, (o) => o);
  } catch (err) {
    if (err instanceof DomainError && err.code === "space_not_found") return undefined;
    throw err;
  }
}

/**
 * An element as a proposal keeps it: a new highlight's card names its highlight (QuoteCardData.highlight), as the
 * write that made it did, so applying the proposal makes it that highlight's card again
 */
function proposedInput(el: ReturnType<typeof opened>["elements"][number], real: ReturnType<typeof opened>): ElementInput {
  const input = inputOf(el);
  if (el.kind !== "quote" || !el.cardId || real.elements.some((e) => e.id === el.id)) return input;
  const data = input.data as Record<string, unknown>;
  return { ...input, data: { ...data, customData: { ...(data.customData as object), highlight: el.cardId } } };
}

/** a write's summary as a proposal's: 「加了 3 個節點」 is 「提議加 3 個節點」 */
const proposedWords = (summary: string) => `提議${summary.replace(/^(在白板)?([加改刪])了/, "$1$2")}`;

const same = (a: ElementInput | null | undefined, b: ElementInput | null | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** the elements a proposal would really change (one added and deleted again, or put back as it was, is none) */
export const proposedIds = (p: Pick<BoardProposal, "before" | "after">): string[] => Object.keys(p.after).filter((id) => !same(p.before[id], p.after[id]));

/**
 * One write: made on the board as proposed so far, checked by really saving it (and taking that back), and kept in the
 * proposal; nothing is written. `seen`: each element's version as the agent last saw it in this message, updated with
 * what it proposed.
 */
export function writeBoard(
  deps: BoardDeps, spaceId: string, context: AgentContext, seen: Map<string, number>, words: BoardWords,
  make: (o: ReturnType<typeof opened>) => BoardWrite,
): ToolOutcome {
  try {
    const real = opened(deps, spaceId);
    const tried = onProposed(deps, spaceId, context, (o): { outcome: ToolOutcome } | { batch: SaveBatch; after: Record<string, ElementInput | null>; outcome: ToolOutcome; versions: Record<string, number> } => {
      const made = make(o);
      if ("error" in made) return { outcome: fail(made.error, words.failed) };
      const { batch } = made;
      if (!batch.upserts.length && !batch.deletes.length) return { outcome: { content: json({ ok: true, changed: 0 }), summary: made.summary } };
      const result = deps.canvas.save(spaceId, batch);
      if (result.conflicts.length) return { outcome: fail(words.conflict(result.conflicts.length), words.changed) };
      const now = new Map(opened(deps, spaceId).elements.map((e) => [e.id, e]));
      const ids = [...batch.upserts.map((u) => u.id), ...batch.deletes];
      const after = Object.fromEntries(ids.map((id) => [id, now.has(id) ? proposedInput(now.get(id)!, real) : null]));
      const answer = made.answer(result.versions, result.revision);
      return {
        batch, after, versions: result.versions,
        outcome: { content: json(answer && typeof answer === "object" ? { ...answer, proposed: true } : answer), summary: proposedWords(made.summary) },
      };
    });
    if (!("batch" in tried)) return tried.outcome;
    // kept with what waited (one the board outran was let go above: this starts anew)
    const waits = context.proposals.pending();
    const was = waits?.content as BoardProposal | undefined;
    const there = new Map(real.elements.map((e) => [e.id, e]));
    const before = { ...was?.before };
    const versions = { ...was?.versions };
    for (const id of Object.keys(tried.after)) {
      if (id in before) continue;
      const e = there.get(id);
      before[id] = e ? inputOf(e) : null;
      versions[id] = e?.version ?? 0;
    }
    const proposal: BoardProposal = { batches: [...(was?.batches ?? []), tried.batch], before, after: { ...was?.after, ...tried.after }, versions };
    const changed = proposedIds(proposal);
    // (counted as the panel lists them: an element an arrow was only bound to is not a place)
    const places = changed.length && Math.max(1, changed.filter((id) => showsChange(proposal.before[id], proposal.after[id])).length);
    if (places) {
      context.proposals.put({ base: waits?.base ?? real.revision, content: proposal, places });
      for (const [id, v] of Object.entries(tried.versions)) seen.set(id, v);
      for (const id of tried.batch.deletes) seen.delete(id);
    } else {
      // it comes to nothing: the board is seen as it is again, with the versions it has
      context.proposals.withdraw();
      for (const id of Object.keys(proposal.after)) {
        const e = there.get(id);
        if (e) seen.set(id, e.version); else seen.delete(id);
      }
    }
    return tried.outcome;
  } catch (err) {
    if (err instanceof DraftError) return fail(`${err.message}（什麼都沒有寫入）`, words.failed);
    if (err instanceof DomainError && err.code === "space_not_found") return fail(words.gone, "白板不在了");
    throw err;
  }
}

/**
 * On a diagram: whether applying left a node or a link pointing (`parent`, `from`, `to`) at one that is not there, which
 * it did not before: the owner deleted what the proposal links to, or linked to what it deletes, since it was proposed.
 */
function endsGone(elements: ElementRecord[], proposal: BoardProposal, touched: ReadonlySet<string>): boolean {
  const there = new Set(elements.map((e) => e.id));
  const ends = (data: unknown) => (["parent", "from", "to"] as const).flatMap((key) => {
    const ref = (data as Record<string, unknown> | null)?.[key];
    return typeof ref === "string" ? [ref] : [];
  });
  return elements.some((e) => (e.kind === "node" || e.kind === "link") && ends(e.data).some((ref) => {
    if (there.has(ref) || !(touched.has(e.id) || touched.has(ref))) return false;
    // (it pointed there already, at nothing, before the proposal: not this one's doing)
    return !(touched.has(e.id) && ends(proposal.before[e.id]?.data).includes(ref));
  }));
}

/**
 * Writes what a proposal holds, as one save of every element it changes on the version it was proposed on (one changed
 * since: DomainError "changed_since", nothing written), and returns what undoes it. `fit`: the elements as they are
 * saved (a free board's new ones go above what the board holds by now).
 */
export function applyBoard(
  deps: BoardDeps, spaceId: string, proposal: BoardProposal,
  fit: (upserts: ElementInput[], added: ReadonlySet<string>) => ElementInput[] = (u) => u,
): { snapshot: BoardSnapshot; revision: number } {
  return deps.uow.run(() => {
    opened(deps, spaceId);
    const ids = proposedIds(proposal);
    const added = new Set(ids.filter((id) => proposal.before[id] === null));
    const result = deps.canvas.save(spaceId, {
      upserts: fit(ids.flatMap((id) => proposal.after[id] ?? []), added),
      deletes: ids.filter((id) => proposal.after[id] === null),
      base: Object.fromEntries(ids.map((id) => [id, proposal.versions[id] ?? 0])), atomic: true,
    });
    if (result.conflicts.length || endsGone(opened(deps, spaceId).elements, proposal, new Set(ids))) throw new DomainError("changed_since");
    return { snapshot: { elements: Object.fromEntries(ids.map((id) => [id, proposal.before[id] ?? null])), after: result.versions }, revision: result.revision };
  });
}

/**
 * What an undo would do, for a board's rules to leave some of it (`undoBoard`'s `keep`): the elements it would delete
 * (added by the message, nobody changed since), those it would put back (as the message found them; nobody changed them
 * since, or the message deleted them) and the board as it is. Those changed since are skipped (their save conflicts).
 */
export interface UndoPlan { deletes: Set<string>; restores: Map<string, ElementInput>; elements: ElementRecord[] }

/**
 * What an undo on a diagram of nodes and links (a causal loop diagram's: data of this `type`, with `from` and
 * `to`) leaves as it is: a node it would delete (added by the message) that a link staying still touches (one added or
 * changed since, or one the undo puts back to it), so that no link is left with an end gone.
 */
export const keepLinkedOnUndo = (type: string) => ({ deletes, restores, elements }: UndoPlan): Set<string> => {
  const kept = new Set<string>();
  const ends = (data: unknown) => data as { type?: string; from?: string; to?: string };
  const staying = [
    ...elements.filter((e) => e.kind === "link" && !deletes.has(e.id) && !restores.has(e.id)).map((e) => ends(e.data)),
    ...[...restores.values()].filter((e) => e.kind === "link").map((e) => ends(e.data)),
  ];
  for (const l of staying) {
    if (l.type !== type) continue;
    for (const end of [l.from, l.to]) if (end !== undefined && deletes.has(end)) kept.add(end);
  }
  return kept;
};

/**
 * Puts back what a message wrote: each element as the message found it (the first snapshot of it) on the version the
 * message left it at (the last); one changed after is skipped, the rest are put back. `keep`: of the plan, the
 * elements to leave as they are (a mind map's: a node with one under it that stays, a node put back round a loop).
 * DomainError "changed_since" when nothing could be put back.
 */
export function undoBoard(
  deps: BoardDeps, spaceId: string, changes: AgentChangeRecord[],
  keep: (plan: UndoPlan) => Set<string> = () => new Set(),
): void {
  const before = new Map<string, ElementInput | null>();
  const after = new Map<string, number>();
  for (const c of changes) {
    const s = c.before as BoardSnapshot;
    for (const [id, el] of Object.entries(s.elements)) if (!before.has(id)) before.set(id, el);
    for (const [id, v] of Object.entries(s.after)) after.set(id, v);
  }
  deps.uow.run(() => {
    const o = deps.canvas.open("owner", spaceId);
    if (!o) throw new DomainError("space_not_found");
    // an element changed since stays as it is (its save would conflict): the rest is the plan
    const now = new Map(o.elements.map((e) => [e.id, e.version]));
    const deletes = new Set<string>();
    const restores = new Map<string, ElementInput>();
    for (const [id, el] of before) {
      const v = now.get(id);
      if (el === null) { if (v === after.get(id)) deletes.add(id); } else if (v === undefined || v === after.get(id)) restores.set(id, el);
    }
    const kept = keep({ deletes, restores, elements: o.elements });
    const ids = [...before.keys()].filter((id) => !kept.has(id));
    if (!ids.length) throw new DomainError("changed_since");
    const result = deps.canvas.save(spaceId, {
      upserts: ids.flatMap((id) => before.get(id) ?? []), deletes: ids.filter((id) => before.get(id) === null), base: Object.fromEntries(ids.map((id) => [id, after.get(id) ?? 0])), atomic: false });
    if (result.conflicts.length && !Object.keys(result.versions).length) throw new DomainError("changed_since");
  });
}
