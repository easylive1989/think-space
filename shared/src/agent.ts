import type { WriteAttachment } from "./article-writing";
import type { ElementInput, SpaceKind, TodoRecord } from "./model";

/**
 * AI 生成 (docs/superpowers/specs/2026-11-25-ai-agent-design.md): one agent that edits the article or whiteboard it is
 * opened on, by tools, in the background on the server. Each article and whiteboard has its own conversations
 * (threads); a message is one job.
 */

/**
 * what a thread is on: an article, a whiteboard, 問 AI (one per account, its scopeId is ASK_SCOPE_ID), or a day gone over
 * with the AI (和 AI 一起回顧, its scopeId is the day: 2026-12-22)
 */
export type AgentScope = "article" | "space" | "ask" | "review";

/** 問 AI's scopeId: the account's whole site */
export const ASK_SCOPE_ID = "site";

/**
 * What 問 AI may read (docs/superpowers/specs/2026-12-01-ask-ai-design.md 1): none is everything; given, only the kinds
 * it names. folders: articles in these folders and the folders under them (null: 未分類); spaces, books: all of them
 * or these (books: the ebooks' and listed books' highlights, and those typed by hand). The inbox never is.
 */
export interface AskWithin {
  folders?: (string | null)[];
  spaces?: "all" | string[];
  books?: "all" | string[];
}
/** ids of one kind a scope names at most */
export const ASK_WITHIN_MAX = 500;

/** one conversation on an article or a whiteboard: its title is the first message's first words */
export interface AgentThread { id: string; title: string; createdAt: number; updatedAt: number }

/** a thread with the place it is on (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md 3): 問 AI's ("ask",
 * "site"), an article's or a board's, with its name; gone: the article or board is not there any more */
export interface AgentPlaceThread extends AgentThread { scope: AgentScope; scopeId: string; name?: string; gone?: true; /** 問 AI's: what the todo worked on in it says */ todo?: string }

export type AgentJobStatus = "running" | "done" | "failed" | "stopped";

/** why a message failed: the provider's (invalid_key…), the model's (bad_answer: it kept calling tools wrongly), or ours */
export type AgentFailure = "invalid_key" | "rate_limited" | "refused" | "cut_off" | "bad_answer" | "timeout" | "interrupted" | "error";

/** a tool the agent called, as the activity under its message shows it */
export interface AgentStepView { tool: string; summary: string; ok: boolean }

/**
 * something the agent wrote: the article (its version after) or the whiteboard (its revision after, and ids: the
 * elements it added, changed or deleted, for an open canvas to read again; added: those of them it added)
 */
export interface AgentChangeView { seq: number; kind: AgentScope; targetId: string; version: number; ids?: string[]; added?: string[] }

/**
 * What a message proposes to change (docs/superpowers/specs/2026-12-02-ai-proposals-design.md): nothing is written until
 * the owner applies it. pending: waiting for the owner; applied; rejected; outdated: the article was changed after it
 * was proposed, so it was not (and cannot be) applied.
 */
export type AgentProposalStatus = "pending" | "applied" | "rejected" | "outdated";

/** a message's proposal as the conversation shows it: how many places it changes */
export interface AgentProposalView {
  id: string; status: AgentProposalStatus; places: number;
  /** applied in part: how many of its places the owner left out */
  declined?: number;
}

/** a board's proposal in full: each element it touches as the board has it and as it would be (board-proposal.ts) */
export interface BoardProposalView extends AgentProposalView {
  base: number;
  updatedAt: number;
  before: Record<string, ElementInput | null>;
  after: Record<string, ElementInput | null>;
}

/**
 * which places of a proposal to write (the rest is left out): an article's title and its body's hunks (`articleHunks`);
 * a board's: every element but those `declined` (and what cannot be without them: board-proposal.ts `declinedWith`)
 */
export interface AgentPick { title?: boolean; hunks?: number[]; declined?: string[] }

/** an article's proposal in full: the article as it was proposed on, and as it would be */
export interface ArticleProposal extends AgentProposalView {
  /** the article's version it was proposed on */
  base: number;
  /** when it was last added to: a pick is made on the proposal as it was read */
  updatedAt: number;
  before: { title: string; body: string };
  after: { title: string; body: string };
}

/** cached: the part of input the provider read from its cache */
export interface AgentTokens { input: number; cached: number; output: number }

export interface AgentJob {
  id: string;
  threadId: string;
  createdAt: number;
  /** the owner's words */
  text: string;
  /** how many files the owner attached */
  files: number;
  status: AgentJobStatus;
  /** the agent's words (as far as they came, while it runs) */
  reply: string;
  steps: AgentStepView[];
  changes: AgentChangeView[];
  /** it used up its steps and stopped halfway: the owner may say 繼續 */
  limited?: boolean;
  error?: AgentFailure;
  /** the model asked (absent: a proposal from outside the site; a message from before 2026-12-26 that did not fail) */
  model?: string;
  /** why it failed, in the provider's words (keys hidden) */
  detail?: string;
  /**
   * how long it took, how many times the model was asked, and the tokens of its answers (absent: none said). Absent: it
   * runs, or is not known (from before it was counted, or the server restarted while it ran)
   */
  used?: { ms: number; asks: number; tokens?: AgentTokens };
  /** its changes were undone */
  undone?: boolean;
  /** what it proposes (the newest message that added to a proposal carries it) */
  proposal?: AgentProposalView;
  /** 問 AI: what it was asked within (none: everything) */
  within?: AskWithin;
  /** the owner turned 搜尋網路 on for it */
  webSearch?: true;
  /**
   * not the owner's message: what proposed its changes from outside the site (the connector: "Claude", "ChatGPT", a
   * client's name; "CLI"; "API token"). It has no words and no reply, only its proposal
   */
  source?: string;
}

/** a proposal that waits for the owner, wherever it is (the nav's count, the list of them) */
export interface WaitingProposal {
  id: string;
  scope: "article" | "space";
  scopeId: string;
  /** the article's title, the board's name */
  title: string;
  /** a board's kind (none: a free board) */
  boardKind?: SpaceKind;
  places: number;
  /** who proposed it from outside the site; none: AI 生成 on the site */
  source?: string;
  updatedAt: number;
}

/** the proposal that waits on an article (or whiteboard), and the thread whose message carries it */
/** `source`: who proposed it when not the site's AI 生成 (the Claude connector, the CLI) */
export interface AgentWaiting { threadId: string; proposal: AgentProposalView; source?: string }

/** a thread and its messages, oldest first */
export interface AgentThreadView { thread: AgentThread; jobs: AgentJob[] }

/** the owner's new message to the agent on an article or a whiteboard */
export interface AgentStart {
  /** the thread it goes on; none: a new thread */
  threadId?: string;
  text: string;
  /** images, PDFs and text files: sent along with this message only, never kept */
  files: WriteAttachment[];
  /** the article's text the owner selected */
  selection?: string;
  /** the words around the owner's cursor, to say where it is */
  cursor?: { before: string; after: string };
  /** a whiteboard's elements the owner selected */
  selected?: string[];
  /** the part of the whiteboard the owner sees: what is added without a place goes near it */
  view?: { x: number; y: number; width: number; height: number };
  /** 問 AI: what to read (none: everything) */
  within?: AskWithin;
  /** the owner turned 搜尋網路 on for this message: the provider's own web search may be used (none: never) */
  webSearch?: boolean;
  /** 問 AI, a new conversation: the todo it is to work on (和 AI 一起做) */
  todo?: string;
}

/** one message's words at most */
export const AGENT_MAX_MESSAGE = 10_000;
/** threads kept on an article or whiteboard, and messages on a thread; older ones go */
export const AGENT_KEEP_THREADS = 20;
/** 問 AI keeps more: they are all on one page */
export const ASK_KEEP_THREADS = 50;
export const agentKeepThreads = (scope: AgentScope) => (scope === "ask" ? ASK_KEEP_THREADS : AGENT_KEEP_THREADS);
export const AGENT_KEEP_PER_THREAD = 50;
/** how much of a selection, and of the words around the cursor, go along */
export const AGENT_MAX_SELECTION = 20_000;
export const AGENT_MAX_CURSOR = 2_000;
/** selected elements that go along at most */
export const AGENT_MAX_SELECTED = 500;
/** a thread's title: the first message's first characters */
export const AGENT_TITLE_MAX = 30;

/** 和 AI 一起回顧 (docs/superpowers/specs/2026-12-23-review-chat-design.md): the day the owner is asked to go over, and what it had */
export interface ReviewInvite {
  day: string;
  counts: { articles: number; books: number; spaces: number; highlights: number; notes: number };
  /** how many todos there are to do, when one or two of them would be asked about first */
  todos?: number;
}

/** todos the AI offers at a review's end: nothing is on the list until the owner chooses. `added`: answered, how many were taken */
export interface ReviewTodoOffer {
  id: string;
  items: { text: string; sourceId?: string }[];
  added?: number;
}

/** a todo the review asks about at its start, as it is now; `answered`: the owner said, or ended it */
export interface ReviewAsk { todo: TodoRecord; answered?: boolean }

/** a day's review threads, with how many questions the AI planned, the note it saved (still there) and the todos it offered */
export interface ReviewThreads {
  threads: AgentThread[];
  planned?: number;
  note?: { id: string; title: string };
  todos?: ReviewTodoOffer;
  asks?: ReviewAsk[];
}
