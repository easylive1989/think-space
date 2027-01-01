import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type FocusEvent } from "react";
import { Link, useLocation } from "wouter";
import {
  AGENT_MAX_MESSAGE, ASK_SCOPE_ID, WRITE_MAX_ATTACHMENTS, keysForChoice, type AgentFailure, type AgentJob, type AgentPlaceThread, type AgentScope, type AskWithin, type ElementSummary, type ReviewThreads,
} from "@think/shared";
import { api, ApiError } from "../api/client";
import { useAgent, type Agent } from "../ai/use-agent";
import { JobProposal } from "../ai/ProposalCard";
import { readAgentSize } from "../reader/article-look";
import { deviceStorage } from "../ui/device-storage";
import { useAskPlaceLendsNone, useAskPlaceShown, type AskLaunch, type TodoLaunch } from "../shell/ask-launch";
import { renderMarkdown } from "../cards/markdown";
import { useMathRenderer } from "../cards/use-math";
import { mentionResolver } from "../cards/mention-resolver";
import { MentionMenu, type MentionMenuHandle } from "../cards/MentionMenu";
import { attachFiles, dropPreviews, type Attached } from "../reader/ai/attachments";
import { previewHtml } from "../reader/ai/ai-text";
import { summaryTarget, targetHref } from "../search/SearchResults";
import { missingKeys } from "../settings/browser-keys";
import { Menu } from "../ui/Menu";
import { timeAgo } from "../ui/TimeAgo";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { bookPlace, type BookPlace } from "./book-place";
import { keepWebChoice, lastSentWeb, readWebChoices } from "./web-choice";
import { citationsOf, citeView, nameView, noteOf, stepCounts, type Citation } from "./citations";
import { keepAskDraft, keepAskNamed, readAskDraft, readAskNamed } from "./draft";
import { NAMED_MAX, namedQuery, splitNamed, withNamed, type Named } from "./named";
import { useFollowEnd } from "./follow";
import type { Here } from "./here";
import { scopeSummary } from "./scope";
import { folderPathOf, ScopeDialog, ScopeTicks, type ScopeSources } from "./ScopePicker";
import { threadDays, type ThreadDay } from "./thread-days";
import { splitQuote, withQuote } from "./quote";
import { usageLine } from "./usage";
import { iconProps } from "../canvas/icon-props";
import { AskMascot } from "../ai/AskMascot";
import { askedTodosJob, offeredTodosJob, reviewProgress, savedNoteJob, shortDay } from "./review";
import { ReviewAsks } from "./ReviewAsks";
import { TodoBar, useThreadTodo } from "./TodoBar";
import { todosChanged } from "../reader/todos-changed";
import { ReviewTodos, type TodoDrafts } from "./ReviewTodos";
import { confirmFirst } from "../ui/confirm";
import { leaving, useLeaving } from "../ui/leaving";
import { MakeRoom } from "../ui/MakeRoom";
import { isImeKey } from "../ui/ime";

const FAILURES: Record<AgentFailure, string> = {
  invalid_key: t("ai.badKey"), rate_limited: t("ai.quota"), refused: t("ai.refused"), cut_off: t("ai.truncated"),
  bad_answer: t("ai.toolLoop"), timeout: t("ai.tooLong"), interrupted: t("ai.restarted"), error: t("ai.unfinished"),
};
const REFUSALS: Record<string, string> = {
  ai_busy: t("ai.busy"),
  network: t("ai.offline"),
  quota_exceeded: t("ai.filesFull"),
  uploads_busy: t("ai.filesBusy"),
  html_article: t("ai.htmlNo"),
};
const refusal = (err: unknown) => (err instanceof ApiError && REFUSALS[err.code]) || t("ai.failed");

const EXAMPLES = [["ask.example1Kind", "ask.example1"], ["ask.example2Kind", "ask.example2"], ["ask.example3Kind", "ask.example3"]] as const;
/** a conversation on an article or board can change it: what it can be asked */
const PLACE_EXAMPLES = [["ask.placeExample1Kind", "ask.placeExample1"], ["ask.placeExample2Kind", "ask.placeExample2"], ["ask.placeExample3Kind", "ask.placeExample3"]] as const;
const DAY_NAMES: Record<ThreadDay, string> = { today: t("ask.today"), yesterday: t("ask.yesterday"), week: t("ask.lastWeek"), earlier: t("ask.earlier") };
const ClipIcon = () => <svg {...iconProps}><path d="M16 9.6 9.4 16.2a4 4 0 0 1-5.6-5.6l6.9-6.9a2.6 2.6 0 0 1 3.7 3.7l-6.9 6.9a1.3 1.3 0 0 1-1.9-1.9l6.3-6.3" /></svg>;
const SendIcon = () => <svg {...iconProps} strokeWidth={1.8}><path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" /></svg>;
const StopIcon = () => <svg {...iconProps}><rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor" /></svg>;
const GlobeIcon = ({ size = 20 }: { size?: number }) => <svg {...iconProps} width={size} height={size}><circle cx="10" cy="10" r="7.25" /><ellipse cx="10" cy="10" rx="3" ry="7.25" /><path d="M2.75 10h14.5" /></svg>;
const FolderIcon = () => <svg {...iconProps} width={16} height={16}><path d="M3 6.5V15h14V8.5H9.5L8 6.5z" /></svg>;
const Down = () => <svg {...iconProps} width={14} height={14}><path d="m6 8 4 4 4-4" /></svg>;

/**
 * 問 AI (docs/superpowers/specs/2026-12-01-ask-ai-design.md): ask what you have read and written, and get an answer
 * that says where each thing came from. A dialog over any page since 2026-12-03 (Paul's ask; shell/AskLauncher opens
 * it from its floating button): the questions asked before on the left, the conversation on the right, a source in a
 * sheet over it. The agent runs on the server, as AI 生成, so an answer goes on while the dialog is closed.
 */
export function AskPage({ open, want, quote: selected, here, onClose, onAnswered }: {
  open: boolean;
  /** a conversation to show (an old /ask/<id> address, 看提議 on an article or board) */
  want: AskLaunch["want"];
  /** the words selected on the page as it was opened: they go with the next question, as a quote */
  quote: { text: string; seq: number } | null;
  /** what the page under the dialog shows: offered to the question */
  here: Here | null;
  onClose(): void;
  /** an answer ended while the dialog was closed */
  onAnswered(): void;
}) {
  const [, navigate] = useLocation();
  /** the conversation's text size, chosen on 設定 › 閱讀 (read again as the dialog opens) */
  const [textSize, setTextSize] = useState(() => readAgentSize(deviceStorage()));
  useEffect(() => { if (open) setTextSize(readAgentSize(deviceStorage())); }, [open]);
  // (2026-12-12, Paul's ask) the first opening is a new question, not the one asked last: the ones before are on the left
  const askAgent = useAgent("ask", ASK_SCOPE_ID, { open, onWrote: () => {}, first: want && !want.scope ? want.threadId || null : null });
  // the article or board the page shows, when AI may propose changes to it: the page's own conversations
  const shownPlace = useAskPlaceShown();
  const lendsNone = useAskPlaceLendsNone();
  /** every conversation, of 問 AI and of each article and board, for 之前問過的 */
  const [allThreads, setAllThreads] = useState<AgentPlaceThread[] | null>(null);
  /** the thread to show on a place the page does not show (picked from 之前問過的) */
  const awayWant = useRef<string | null>(null);
  /** 和 AI 一起回顧: the day whose review is to begin once its place is read and has no conversation yet */
  const kickoff = useRef<string | null>(null);
  const readThreads = () => { void api.aiThreads().then(setAllThreads, () => {}); };
  /** the place of the conversation shown; null: a new one (its place is the tag's, below) */
  const [current, setCurrent] = useState<{ scope: AgentScope; scopeId: string } | null>(want?.scope && want.scopeId ? { scope: want.scope, scopeId: want.scopeId } : null);
  const dialog = useRef<HTMLDialogElement>(null);
  /** the questions asked before, over the conversation where the dialog is narrow */
  const [history, setHistory] = useState(false);
  const [within, setWithin] = useState<AskWithin | undefined>(undefined);
  const [sources, setSources] = useState<ScopeSources | null>(null);
  const [picking, setPicking] = useState(false);
  /** the scope's ticks, opened from the button in the box */
  const [scopeOpen, setScopeOpen] = useState(false);
  const scopePop = useRef<HTMLDivElement>(null);
  const scopeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!scopeOpen) return;
    const away = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!scopePop.current?.contains(at) && !scopeButton.current?.contains(at)) setScopeOpen(false);
    };
    document.addEventListener("pointerdown", away);
    // the ticks are where a keyboard goes next: the box sits before the composer, so Tab alone would not reach it
    scopePop.current?.querySelector<HTMLElement>("input, button")?.focus();
    return () => document.removeEventListener("pointerdown", away);
  }, [scopeOpen]);
  const [text, setTyped] = useState(readAskDraft);
  /** 和 AI 一起做: the todo the new conversation is to be on, until it is sent; the question typed before it waits (its files here) */
  const [doing, setDoing] = useState<{ id: string; files: Attached[] } | null>(null);
  /** whose draft is in the box now, for what comes back later (a message sent, a file read) */
  const doingNow = useRef(doing);
  doingNow.current = doing;
  const setText = (words: string) => { setTyped(words); if (!doing) keepAskDraft(words); };
  // what the question names (@ or [[): read first, whatever the scope; kept with the draft
  const [named, setNamedState] = useState<Named[]>(readAskNamed);
  const setNamed = (list: Named[]) => { setNamedState(list); if (!doing) keepAskNamed(list); };
  const [asking, setAsking] = useState<{ query: string; from: number; to: number } | null>(null);
  // what the page under the dialog shows, offered as a tag (an article in 文件 or the inbox, a board, a book); an inbox
  // article is not looked up (a lookup says it is not there), so its title is read as the inbox page reads it
  const hereId = here?.id;
  const hereInbox = !!here?.inbox;
  const [inboxTitle, setInboxTitle] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    if (!open || !hereInbox || !hereId || inboxTitle?.id === hereId) return;
    let live = true;
    api.inboxArticle(hereId).then((a) => { if (live) setInboxTitle({ id: hereId, title: a.title }); }, () => {});
    return () => { live = false; };
  }, [open, hereInbox, hereId, inboxTitle?.id]);
  const hereSummary = hereId && !hereInbox ? mentionResolver.get(hereId) : undefined;
  const hereLabel = hereInbox ? (inboxTitle && inboxTitle.id === hereId ? inboxTitle.title : undefined)
    : hereSummary?.status === "ok" && hereSummary.kind !== "highlight" ? hereSummary.label : undefined;
  // (2026-12-11, Paul's ask) what the page shows goes with every question unless taken away with ×, until the dialog opens
  // again or the page changes; not kept with the draft, so it never outlives its page
  const [hereOn, setHereOn] = useState(true);
  // 搜尋網路 stays with each conversation (docs/adr/0146-web-search-per-conversation.md, webOn below); a new one starts
  // off, and is off again when the dialog opens
  const [newWeb, setNewWeb] = useState(false);
  useEffect(() => { if (!open) setNewWeb(false); }, [open]);
  const [webChoices, setWebChoices] = useState(readWebChoices);
  useEffect(() => { if (open) setHereOn(true); }, [open, hereId]);
  // (a day's review is not about the page under it, nor is a todo's first message: its tag is neither offered nor sent)
  const hereKnown = !doing && current?.scope !== "review" && hereId && hereLabel !== undefined && !named.some((n) => n.id === hereId) ? { id: hereId, label: hereLabel } : null;
  const hereTag = hereKnown && hereOn && named.length < NAMED_MAX ? hereKnown : null;
  const offerHere = hereKnown && !hereOn && named.length < NAMED_MAX ? hereKnown : null;
  const asked = hereTag ? [hereTag, ...named] : named;

  // (2026-12-14, Paul's ask) the words selected as it was opened, until sent or taken away; each opening takes them anew
  const [quote, setQuote] = useState<string | null>(selected?.text ?? null);
  const quoteSeq = selected?.seq;
  useEffect(() => { if (open) setQuote(selected?.text ?? null); }, [open, quoteSeq]);
  const dismissed = useRef<number | null>(null);
  const caretTo = useRef<number | null>(null);
  const menu = useRef<MentionMenuHandle>(null);
  // pictures and files sent with this question only (not kept)
  const [files, setFiles] = useState<Attached[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const waiting = useRef<Attached[]>([]);
  waiting.current = doing?.files ?? [];
  useEffect(() => () => dropPreviews([...filesRef.current, ...waiting.current]), []);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [noKey, setNoKey] = useState(false);
  const [toast, setToast] = useState<{ text: string; href?: string } | null>(null);
  /** a source opened from its citation: what it is and what it says, then the whole of it */
  const [sheet, setSheet] = useState<{ id: string; n?: number; name?: string; summary: ElementSummary } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [, redraw] = useState(0);
  useEffect(() => mentionResolver.subscribe(() => redraw((n) => n + 1)), []);

  // the dialog is opened and closed as the launcher says; Esc, a click outside and × all close it there
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // no key yet: the question box isn't there, so the way to set one is where focus goes
      (box.current ?? d.querySelector<HTMLElement>(".ask-nokey a, .ask-nokey button") ?? d.querySelector<HTMLElement>("button"))?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    let live = true;
    void api.agentSettings().then((s) => missingKeys(keysForChoice(s))).then((missing) => { if (live) setNoKey(missing.length > 0); }, () => {});
    Promise.all([api.listFolders(), api.listSpaces(), __TRIAL__ ? Promise.resolve([]) : api.listEbooks()]).then(
      ([folders, spaces, books]) => { if (live) setSources({ folders, spaces, books }); }, () => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.href ? 8000 : 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const addFiles = async (adding: File[]) => {
    if (!adding.length) return;
    setReading(true);
    const added = await attachFiles(filesRef.current, adding);
    setReading(false);
    if (doingNow.current?.id !== doing?.id) {
      // read for a draft no longer in the box: the question's waits with it, a todo's message let go is gone
      if (doing) dropPreviews(added.files);
      else setDoing((d) => d && { ...d, files: added.files });
      return;
    }
    setFiles(added.files);
    setNotices(added.notices);
  };
  const dropFile = (i: number) => setFiles((was) => {
    dropPreviews([was[i]!]);
    return was.filter((_, j) => j !== i);
  });
  /** the @query under the caret, if any: opens or moves the menu */
  const lookAtCaret = (el: HTMLTextAreaElement) => {
    const at = el.selectionStart === el.selectionEnd ? namedQuery(el.value, el.selectionStart) : null;
    // Esc closes the menu for this @ until it is typed again
    if (!at || at.from !== dismissed.current) dismissed.current = null;
    setAsking(at && named.length + (hereTag ? 1 : 0) < NAMED_MAX && dismissed.current === null ? { ...at, to: el.selectionStart } : null);
  };
  const pickNamed = (target: { id: string; label: string }) => {
    if (!asking) return;
    const words = text.slice(0, asking.from) + text.slice(asking.to);
    setText(words);
    if (!named.some((n) => n.id === target.id)) setNamed([...named, target].slice(0, NAMED_MAX));
    setAsking(null);
    caretTo.current = asking.from;
  };
  // after a pick, the caret goes where the @words were, before anything else is typed
  useLayoutEffect(() => {
    if (caretTo.current === null || !box.current) return;
    box.current.focus();
    box.current.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = null;
  });

  // (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md 2) a conversation is on one place: a new one is on the
  // page's article or board while its tag is on, else 問 AI's own (it only reads)
  const placeHere = shownPlace && hereId === shownPlace.id && !hereInbox ? shownPlace : null;
  // a new conversation while the article or board the page shows is still being read: a message now would go as 問 AI's
  // own (only reading), so it waits until the page lends it, or says it lends nothing
  const placePending = !current && !!here?.lends && hereOn && !placeHere && lendsNone !== hereId;
  const newOn = hereOn && placeHere ? { scope: placeHere.scope, scopeId: placeHere.id } : { scope: "ask" as AgentScope, scopeId: ASK_SCOPE_ID };
  const on = current ?? newOn;
  const onHere = !!placeHere && on.scope === placeHere.scope && on.scopeId === placeHere.id;
  const awayOn = on.scope !== "ask" && !onHere ? on : null;
  // a day's review shows its conversation (one a day), unless another was picked
  const awayFirst = awayOn?.scope === "review" && !awayWant.current ? undefined : awayWant.current;
  const away = useAgent(awayOn?.scope ?? "ask", awayOn?.scopeId ?? "", { open, off: !awayOn, onWrote: () => {}, first: awayFirst });
  const agent: Agent = on.scope === "ask" ? askAgent : onHere ? placeHere!.agent : away;
  const reviewDay = on.scope === "review" ? on.scopeId : null;
  const webOn = agent.threadId ? webChoices[agent.threadId] ?? lastSentWeb(agent.jobs, agent.threadId) : newWeb;
  /** the globe's last press while a message is sent: it is for the one after */
  const webPressed = useRef<{ threadId: string | null; on: boolean } | null>(null);
  const pressWeb = () => {
    webPressed.current = { threadId: agent.threadId, on: !webOn };
    if (agent.threadId) setWebChoices(keepWebChoice(agent.threadId, !webOn));
    else setNewWeb(!webOn);
  };
  /** a day's review: the questions planned, the note saved, the todos asked about and offered, read again as each message ends (and when `again` goes up) */
  const [reviewInfo, setReviewInfo] = useState<({ day: string } & Pick<ReviewThreads, "planned" | "note" | "todos" | "asks">) | null>(null);
  const [again, setAgain] = useState(0);
  const placeName = on.scope === "ask" ? null : on.scope === "review" ? t("review.name", { day: shortDay(on.scopeId) })
    : allThreads?.find((th) => th.scope === on.scope && th.scopeId === on.scopeId)?.name ?? (onHere ? hereLabel : undefined) ?? t("ask.unnamed");
  // the page changed to another place: a conversation on the one before is not carried over (one of 問 AI's or a review's is)
  const herePlaceId = placeHere?.id;
  useEffect(() => { setCurrent((c) => (c && c.scope !== "ask" && c.scope !== "review" && c.scopeId !== herePlaceId ? null : c)); }, [herePlaceId]);
  // back on the place of the conversation shown (it was taken on from another page): the page's own hook shows it
  const awayThread = useRef<string | null>(null);
  if (awayOn && away.threadId) awayThread.current = away.threadId;
  useEffect(() => {
    const tid = awayThread.current;
    if (!onHere || !current || !placeHere || !tid) return;
    awayThread.current = null;
    if (placeHere.agent.threadId !== tid) void placeHere.agent.pick(tid).catch(() => {});
  }, [onHere]);
  // the list of every conversation: read when the dialog opens and as a conversation changes
  const lastStatus = agent.jobs.at(-1)?.status;
  useEffect(() => { if (open) readThreads(); }, [open, agent.threadId, agent.jobs.length, lastStatus]);
  // (Paul's choice A) a message of this dialog ends with a proposal: the dialog makes way, the page shows it
  const sentHere = useRef(false);
  const ended = agent.jobs.at(-1);
  useEffect(() => {
    if (!sentHere.current || !ended || ended.status === "running") return;
    sentHere.current = false;
    // (stopped by the owner, it stays: they are looking at it)
    if (ended.status === "done" && ended.proposal?.status === "pending" && onHere && open) onClose();
  }, [ended?.id, ended?.status]);
  // a question asked for (an old /ask/<id> address), when the dialog was already there; a conversation of an article's or
  // a board's is picked on that place's own agent also as the dialog first comes (問 AI's own is its `first`)
  const wanted = useRef(want?.scope || want?.todo ? undefined : want?.seq);
  useEffect(() => {
    if (!want || want.seq === wanted.current) return;
    wanted.current = want.seq;
    if (want.todo) startTodo(want.todo);
    else if (want.scope === "review" && !want.threadId && want.scopeId) startReview(want.scopeId, !want.look);
    else pick({ id: want.threadId, scope: want.scope ?? "ask", scopeId: want.scopeId ?? ASK_SCOPE_ID });
  }, [want?.seq]);
  // 和 AI 一起回顧: the day's place is read; no conversation yet, the first message begins it
  useEffect(() => {
    const day = kickoff.current;
    if (!day || !awayOn || awayOn.scope !== "review" || awayOn.scopeId !== day || away.threads === null || away.threadsOf !== `review:${day}`) return;
    kickoff.current = null;
    if (away.threads.length === 0 && away.jobs.length === 0 && !away.running) void send(t("review.firstMessage"));
  }, [away.threads, away.threadsOf, awayOn?.scopeId]);
  const lastReviewStatus = reviewDay ? agent.jobs.at(-1)?.status : undefined;
  useEffect(() => {
    if (!reviewDay || !open) return;
    let live = true;
    api.reviewThreads(reviewDay).then((v) => { if (live) setReviewInfo({ day: reviewDay, ...(v.planned ? { planned: v.planned } : {}), ...(v.note ? { note: v.note } : {}), ...(v.todos ? { todos: v.todos } : {}), ...(v.asks ? { asks: v.asks } : {}) }); }, () => {});
    return () => { live = false; };
  }, [reviewDay, open, agent.jobs.length, lastReviewStatus, again]);
  /** 和 AI 一起做: the todo the conversation shown is on */
  const [threadTodo, setThreadTodo] = useThreadTodo(on.scope === "ask" ? agent.threadId : null, open);
  const review = reviewInfo && reviewInfo.day === reviewDay ? reviewInfo : null;
  const progress = reviewDay ? reviewProgress(agent.jobs, review?.planned, !!review?.note) : null;
  const noteJob = review?.note ? savedNoteJob(agent.jobs) : undefined;
  const asksJob = review?.asks ? askedTodosJob(agent.jobs) : undefined;
  const todosJob = review?.todos ? offeredTodosJob(agent.jobs, review.todos.added === undefined) : undefined;
  /** what the owner changed in the todos offered, kept as they move under a newer message or the dialog goes to another conversation */
  const todoDrafts = useRef<TodoDrafts>(new Map());
  // an answer that ends while the dialog is closed: the button says so
  const wasRunning = useRef(agent.running);
  useEffect(() => {
    if (wasRunning.current && !agent.running && !open) onAnswered();
    wasRunning.current = agent.running;
  }, [agent.running]);

  // a thread opened again asks within what it asked last
  const lastWithin = agent.jobs.at(-1)?.within;
  const lastJobId = agent.jobs.at(-1)?.id;
  useEffect(() => { if (lastJobId) setWithin(lastWithin); }, [agent.threadId, lastJobId]);

  const last = agent.jobs.at(-1);
  // while another conversation is read, the one shown before it stays (docs/adr/0113-pages-keep-what-they-had.md)
  const shownJobs = useRef<AgentJob[]>([]);
  if (!agent.opening) shownJobs.current = agent.jobs;
  const held = agent.opening && shownJobs.current.length > 0 ? shownJobs.current : null;
  useFollowEnd(list, { threadId: agent.threadId, lastJobId: last?.id, running: last?.status === "running", held: !!held });

  /** sends what is typed, or these words (a quick reply of a review; what is typed stays) */
  const send = async (words?: string) => {
    const said = (words ?? text).trim();
    if (!said || sending || reading || placePending || agent.running) return;
    setProblem(null);
    setSending(true);
    try {
      const lent = onHere ? placeHere : null;
      const notReady = lent?.beforeSend ? await lent.beforeSend() : null;
      if (notReady) { setProblem(notReady); return; }
      // a quick reply (or a review's first message) is only its words: what the draft has (tags, files, a quote) stays for it
      const quick = words !== undefined;
      const sent = filesRef.current;
      const threadId = agent.threadId;
      webPressed.current = null;
      // sent before the conversation is read: as its last message was, which the globe does not show yet
      const web = !reviewDay && (threadId && agent.opening && webChoices[threadId] === undefined
        ? lastSentWeb((await api.agentThread(on.scope, on.scopeId, threadId)).jobs, threadId) : webOn);
      const job = await agent.send({
        text: quick ? said : withNamed(withQuote(said, quote), asked), files: quick ? [] : sent.map((f) => f.attachment),
        ...(within ? { within } : {}), ...(web ? { webSearch: true } : {}), ...(lent?.context?.() ?? {}), ...(doing ? { todo: doing.id } : {}),
      });
      // the message says it from now on, unless the globe was pressed meanwhile
      const pressed = webPressed.current as { threadId: string | null; on: boolean } | null;
      if (!reviewDay) setWebChoices(keepWebChoice(job.threadId, pressed && pressed.threadId === threadId && pressed.on !== web ? pressed.on : undefined));
      if (on.scope !== "ask") sentHere.current = true;
      if (doing) todosChanged();
      if (doingNow.current?.id !== doing?.id) {
        // the box was given to another draft meanwhile: that one stays, on its own new conversation
        if (!quick && !doing) { keepAskDraft(""); keepAskNamed([]); setDoing((d) => d && { ...d, files: [] }); }
        if (!quick) dropPreviews(sent);
        if (doingNow.current) askAgent.fresh();
        return;
      }
      setCurrent(on);
      if (quick) return;
      setQuote(null);
      setAsking(null);
      // a todo's first message: the question typed before it comes back
      if (doing) leaveTodo();
      else { dropPreviews(sent); setText(""); setNamed([]); setFiles([]); }
      setNotices([]);
    } catch (err) {
      if (err instanceof ApiError && err.code === "no_api_key") setNoKey(true);
      else if (doing && err instanceof ApiError && err.status === 404) { setProblem(t("ask.todoGone")); todosChanged(); }
      else setProblem(refusal(err));
    } finally {
      setSending(false);
    }
  };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(); };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (asking && !isImeKey(e) && menu.current?.onKeyDown(e.key, e.shiftKey)) { e.preventDefault(); return; }
    if (e.key === "Enter" && !e.shiftKey && !isImeKey(e)) { e.preventDefault(); void send(); }
  };
  const act = async (work: () => Promise<unknown>) => {
    setProblem(null);
    try { await work(); } catch (err) { setProblem(refusal(err)); }
  };
  /** 和 AI 一起做: a new conversation with its first message written, to change or send */
  const startTodo = (todo: TodoLaunch) => {
    setHistory(false);
    setProblem(null);
    // asked for again before it was sent: as the owner left it
    if (doing?.id !== todo.id) {
      if (doing) dropPreviews(filesRef.current);
      setDoing({ id: todo.id, files: doing?.files ?? filesRef.current });
      setFiles([]);
      setNotices([]);
      setAsking(null);
      setTyped(todoFirst(todo.text));
      setNamedState(todo.named.slice(0, NAMED_MAX));
    }
    askAgent.fresh();
    setNewWeb(false);
    setCurrent({ scope: "ask", scopeId: ASK_SCOPE_ID });
    box.current?.focus();
  };
  /** no todo's first message any more: the question typed before it is back in the box */
  const leaveTodo = () => {
    const left = doingNow.current;
    if (!left) return;
    dropPreviews(filesRef.current);
    setDoing(null);
    setTyped(readAskDraft());
    setNamedState(readAskNamed());
    setFiles(left.files);
  };
  const fresh = () => { leaveTodo(); askAgent.fresh(); placeHere?.agent.fresh(); setCurrent(null); setHereOn(true); setNewWeb(false); setProblem(null); setHistory(false); box.current?.focus(); };
  /** 和 AI 一起回顧: that day's conversation, begun when it has none (unless only looked at) */
  const startReview = (day: string, begin = true) => {
    leaveTodo();
    setHistory(false);
    setProblem(null);
    awayWant.current = null;
    kickoff.current = begin ? day : null;
    setCurrent({ scope: "review", scopeId: day });
  };
  /** a conversation of 之前問過的, on whichever place it is */
  const pick = (thread: { id: string; scope: AgentScope; scopeId: string }) => {
    leaveTodo();
    setHistory(false);
    setProblem(null);
    const to = { scope: thread.scope, scopeId: thread.scopeId };
    setCurrent(to);
    if (to.scope === "ask") void act(() => askAgent.pick(thread.id));
    else if (placeHere && to.scope === placeHere.scope && to.scopeId === placeHere.id) void act(() => placeHere.agent.pick(thread.id));
    else if (awayOn && awayOn.scope === to.scope && awayOn.scopeId === to.scopeId) void act(() => away.pick(thread.id));
    // another place: its conversations are read as it is opened, this one first
    else awayWant.current = thread.id;
  };
  const removeThread = (thread: AgentPlaceThread) => act(async () => {
    // (a todo worked on in it has none to go back to: the list under the dialog reads that)
    if (thread.scope === "ask") { await askAgent.remove(thread.id); todosChanged(); }
    else if (onHere && thread.scope === on.scope && thread.scopeId === on.scopeId) await agent.remove(thread.id);
    else await api.deleteAgentThread(thread.scope, thread.scopeId, thread.id);
    setWebChoices(keepWebChoice(thread.id, undefined));
    if (thread.id === agent.threadId) { agent.fresh(); setCurrent(null); setNewWeb(false); }
    readThreads();
  });

  /** a source opened from its citation: what it is and says, in a sheet over the conversation; then the whole of it */
  const openSource = async (id: string, cite?: Citation) => {
    // the inbox article read under the dialog (a lookup does not know it): the dialog makes way for it
    if (here?.inbox && id === here.id) { onClose(); return; }
    let s = mentionResolver.get(id);
    if (!s) s = (await api.lookup([id]).catch(() => []))[0];
    if (!s || s.status !== "ok") { setToast({ text: t("ask.sourceGone") }); return; }
    setSheet({ id, n: reviewDay ? undefined : cite?.n, name: cite?.label, summary: s });
  };
  /** the whole of something: the dialog makes way for the page */
  const go = (href: string) => { onClose(); navigate(href); };

  const saveNote = (job: AgentJob) => act(async () => {
    // (a todo's first message begins with words of the page's own: its note is called what the todo says)
    // (its todo may not have been read yet)
    const todo = threadTodo ?? (on.scope === "ask" && agent.threadId ? await api.todoOfThread(agent.threadId).catch(() => null) : null);
    const { said } = splitQuote(splitNamed(job.text).said);
    const first = todo && said === todoFirst(todo.text);
    const note = noteOf(first ? todo.text : said, job.reply, t("ask.sourcesHeading"));
    const made = await api.createArticle(note);
    const href = `/read/${encodeURIComponent(made.id)}`;
    if (!todo) { setToast({ text: t("ask.saved"), href }); return; }
    try {
      await api.addTodoNote(todo.id, made.id);
      setToast({ text: t("ask.savedOnTodo"), href });
      todosChanged();
    } catch {
      // the note itself is there
      setToast({ text: t("ask.saved"), href });
      setProblem(t("ask.notOnTodo"));
    }
  });
  const copy = (job: AgentJob) => act(async () => {
    await navigator.clipboard.writeText(job.reply);
    setToast({ text: t("ask.copied") });
  });

  const folderName = (id: string) => (sources ? folderPathOf(sources.folders, id) : "") || t("ask.goneFolder");
  const summary = scopeSummary(within, { folder: folderName, uncategorized: t("ask.uncategorized") });
  const scopeLine = summary.all ? t("ask.scopeAllLine") : summary.parts.length === 0 ? t("ask.scopeNothing") : summary.parts.map((p) =>
    p.kind === "folders" ? p.names.join(t("ui.listSep"))
      : p.kind === "spaces" ? (p.count === "all" ? t("ask.scopeSpaces") : t("ask.spacesN", { n: p.count }))
        : p.count === "all" ? t("ask.scopeBooks") : t("ask.booksN", { n: p.count })).join(" · ");
  /** a proposal waits on another conversation of this place than the one shown: said here, so it is never out of sight */
  const elsewhere = on.scope !== "ask" && !agent.running && agent.waiting && agent.waiting.threadId !== agent.threadId ? agent.waiting : undefined;
  const title = agent.threadId ? (allThreads?.find((th) => th.id === agent.threadId) ?? agent.threads?.find((th) => th.id === agent.threadId))?.title : undefined;

  const side = (
    <aside className="ask-side" aria-label={t("ask.side")}>
      <button type="button" className="ask-new" onClick={fresh}>{t("ask.new")}</button>
      <nav className="ask-threads" aria-label={t("ask.before")}>
        <h2>{t("ask.before")}</h2>
        <MakeRoom items=".ask-thread-row" of={allThreads?.map((x) => x.id).join() ?? ""} />
        {allThreads && allThreads.length === 0 && <p className="empty-note">{t("ask.noneBefore")}</p>}
        {threadDays(allThreads ?? [], Date.now()).map((group) => (
        <section key={group.day} className="ask-day" aria-label={DAY_NAMES[group.day]}>
        <h3>{DAY_NAMES[group.day]}</h3>
        <ul>
          {group.threads.map((thread) => (
            <li key={thread.id} className="ask-thread-row">
              <button type="button" className="ask-thread" aria-current={thread.id === agent.threadId ? "true" : undefined}
                onClick={() => pick(thread)}>
                <span className="ask-thread-title">{thread.todo ?? (thread.title || t("ai.noText"))}</span>
                {thread.scope !== "ask" && <span className="ask-thread-place">{thread.scope === "review" ? t("review.name", { day: shortDay(thread.scopeId) }) : thread.gone ? t("ask.placeGone") : thread.name || t("ask.unnamed")}</span>}
                {thread.todo !== undefined && <span className="ask-thread-place">{t("ask.todoThread")}</span>}
                <span className="ask-thread-when">{timeAgo(thread.updatedAt)}</span>
              </button>
              <Menu label={t("ask.threadMenu", { title: thread.todo ?? thread.title })} floating items={[{
                label: t("ask.deleteThread"), danger: true,
                run: async () => { if (await confirmFirst(t("ai.deleteThreadConfirm"), t("ui.delete"))) void removeThread(thread); },
              }]}>⋯</Menu>
            </li>
          ))}
        </ul>
        </section>
        ))}
      </nav>
    </aside>
  );

  return (
    <dialog ref={dialog} className="ask-dialog" aria-labelledby="ask-title" {...{ closedby: "any" }}
      // a sheet or the scope's dialog inside closes too: React passes its close and cancel up the tree, not the browser
      onClose={(e) => { if (e.target !== e.currentTarget) return; setHistory(false); setScopeOpen(false); setAsking(null); onClose(); }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        // Esc closes what is open inside first: the questions before, then the dialog (the menus and the scope take their own)
        if (scopeOpen) { e.preventDefault(); setScopeOpen(false); scopeButton.current?.focus(); return; }
        if (history) { e.preventDefault(); setHistory(false); }
      }}
      onClick={(e) => {
        // a click on the backdrop (where closedby is not known), or on a link to a page of the site: the dialog makes way
        if (e.target === e.currentTarget) { onClose(); return; }
        const a = (e.target as Element).closest?.("a[href^='/']");
        if (a && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey) onClose();
      }}>
      <div className={`ask${history ? " history-on" : ""}`} style={{ "--agent-scale": textSize / 100 } as CSSProperties}>
        {side}
        {history && <div className="ask-scrim" onClick={() => setHistory(false)} aria-hidden="true" />}
        <main className="ask-main">
          <header className="ask-head">
            <button type="button" className="icon-only ask-narrow" aria-label={t("ask.before")} aria-expanded={history}
              onClick={() => setHistory(!history)}><HistoryIcon /></button>
            <h2 id="ask-title"><span className="ask-head-mark" aria-hidden="true"><AskMascot /></span><span className="ask-head-title">{(reviewDay ? placeName : threadTodo ? null : title) || t("ask.title")}</span></h2>
            {reviewDay && <span className="ask-head-review">{t("review.tag")}</span>}
            {progress && progress.kind !== "none" && (
              <span className="ask-head-progress" role="status">{progress.kind === "done" ? t("review.done")
                : progress.left !== undefined && progress.left > 0 ? t("review.progress", { n: progress.n, left: progress.left }) : t("review.progressLast", { n: progress.n })}</span>
            )}
            {current && placeName !== null && !reviewDay && <span className="ask-head-place" title={t("ask.placeHint")}>{t("ask.placeOn", { name: placeName })}</span>}
            <button type="button" className="icon-only ask-narrow" aria-label={t("ask.newShort")} title={t("ask.newShort")} onClick={fresh}><PlusIcon /></button>
            <button type="button" className="icon-only" aria-label={t("ui.close")} title={t("ui.close")} onClick={onClose}><CloseIcon /></button>
          </header>
          {threadTodo && <TodoBar todo={threadTodo} onChanged={setThreadTodo} onProblem={setProblem} />}
          <div className="ask-scroll" ref={list}>
            {held ? (
              // another conversation is being read: the one before stays, only to look at, until it is here
              <ol className="ask-messages" inert aria-hidden="true">{held.map((job) => <Answer key={job.id} job={job} names={!!reviewDay} onLeave={onClose} onOpen={() => {}} onStop={() => {}} onCopy={() => {}} />)}</ol>
            ) : agent.opening && !reviewDay ? <Loading size="sm" /> : agent.jobs.length === 0 && reviewDay ? (
              // read, then begun by itself: the button is for when that did not come through
              <div className="ask-empty">
                <h3>{placeName}</h3>
                {agent.threads === null || sending || agent.threadId ? <p role="status">{t("review.preparing")}</p> : <>
                  <p>{t("review.emptyHint")}</p>
                  {!noKey && <button type="button" className="primary" onClick={() => void send(t("review.firstMessage"))}>{t("review.start")}</button>}
                </>}
              </div>
            ) : agent.jobs.length === 0 ? (
              <div className="ask-empty">
                <h3>{on.scope === "ask" ? t("ask.emptyTitle") : t("ask.emptyTitlePlace")}</h3>
                <p>{on.scope === "ask" ? t("ask.emptyHint") : t("ask.emptyHintPlace", { name: placeName ?? "" })}</p>
                {/* without a key there is no box to fill: the examples would do nothing */}
                {!noKey && <div className="ask-examples" role="group" aria-label={t("ask.examples")}>
                  {(on.scope === "ask" ? EXAMPLES : PLACE_EXAMPLES).map(([kind, key]) => (
                    <button key={key} type="button" className="ask-example" onClick={() => { setText(t(key)); box.current?.focus(); }}>
                      <span className="ask-example-kind">{t(kind)}</span>{t(key)}
                    </button>
                  ))}
                </div>}
              </div>
            ) : (
              <ol className="ask-messages" aria-label={t("ask.chat")} aria-live="polite">
                {agent.jobs.map((job) => (
                  <Answer key={job.id} job={job} names={!!reviewDay} onLeave={onClose} onOpen={(id, cite) => void openSource(id, cite)} onStop={() => void act(() => agent.stop(job.id))}
                    onSave={reviewDay ? undefined : () => void saveNote(job)} onCopy={() => void copy(job)}>
                    {job.id === asksJob && review?.asks && (
                      <ReviewAsks day={review.day} asks={review.asks} onAnswered={(todo, answered) => {
                        setReviewInfo((v) => (v?.asks && v.day === review.day
                          ? { ...v, asks: v.asks.map((a) => (a.todo.id === todo.id ? { todo, ...(answered || a.answered ? { answered: true } : {}) } : a)) } : v));
                        setAgain((n) => n + 1);
                      }} />
                    )}
                    {job.id === noteJob && review?.note && (
                      <div className="ask-review-note">
                        <p className="ask-review-note-title">{review.note.title}</p>
                        <p className="muted">{t("review.noteWhere")}</p>
                        <div className="ask-review-note-actions">
                          <button type="button" className="sm" onClick={() => box.current?.focus()}>{t("review.goOn")}</button>
                          <Link href={`/read/${encodeURIComponent(review.note.id)}`} className="button-link sm primary" onClick={onClose}>{t("review.openNote")}</Link>
                        </div>
                      </div>
                    )}
                    {job.id === todosJob && review?.todos && (
                      <ReviewTodos key={review.todos.id} day={review.day} offer={review.todos} drafts={todoDrafts.current} onLeave={onClose} onGone={() => setAgain((n) => n + 1)}
                        onAnswered={(added) => {
                          setReviewInfo((v) => (v?.todos && v.todos.id === review.todos!.id ? { ...v, todos: { ...v.todos, added } } : v));
                          // (a read under way from before the answer would bring the offer back)
                          setAgain((n) => n + 1);
                        }} />
                    )}
                    {on.scope !== "ask" && !reviewDay && <JobProposal job={job} agent={agent} beforeSend={onHere ? placeHere?.beforeSend : undefined} onProblem={setProblem}
                      onReview={() => onHere ? (onClose(), placeHere?.review()) : go(placeHref(on))}
                      onShow={onHere && placeHere?.show ? () => { onClose(); placeHere.show?.(job); } : undefined} />}
                  </Answer>
                ))}
              </ol>
            )}
          </div>
          {elsewhere && (
            <p className="notice ask-problem ask-elsewhere" role="status">{t("ai.proposalElsewhere", { n: elsewhere.proposal.places })}
              <button type="button" className="sm" onClick={() => void act(() => agent.pick(elsewhere.threadId))}>{t("reader.seeProposal")}</button></p>
          )}
          {problem && <p className="error ask-problem" role="alert">{problem}</p>}
          {noKey ? (
            <p className="notice warn ask-nokey">{t("ai.noKey")} <Link href="/settings/ai" className="button-link sm" onClick={onClose}>{t("reader.toSettings")}</Link></p>
          ) : (
            <form className="ask-form" onSubmit={onSubmit}>
              {progress?.kind === "none" && agent.jobs.length > 0 && !sending && (
                <div className="ask-review-quick" role="group" aria-label={t("review.quick")}>
                  <button type="button" className="chip" onClick={() => void send(t("review.firstMessage"))}>{t("review.start")}</button>
                </div>
              )}
              {progress?.kind === "asking" && !agent.running && !sending && (
                <div className="ask-review-quick" role="group" aria-label={t("review.quick")}>
                  {(["review.skip", "review.nextTopic", "review.wrapUp"] as const).map((key) => (
                    <button key={key} type="button" className="chip" onClick={() => void send(t(key))}>{t(key)}</button>
                  ))}
                </div>
              )}
              {notices.length > 0 && <p className="error ask-notice" role="status">{notices.join(t("ui.listSemi"))}</p>}
              {scopeOpen && sources && (
                <div ref={scopePop} id="ask-scope-pop" className="ask-scope-pop" role="dialog" aria-label={t("ask.scope")}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setScopeOpen(false); scopeButton.current?.focus(); } }}>
                  <p className="ask-scope-pop-note">{t("ask.scopeHint")}</p>
                  <ScopeTicks within={within} sources={sources} onChange={setWithin} onMore={() => { setScopeOpen(false); setPicking(true); }} />
                </div>
              )}
              <div className="ask-box"
                onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
                onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); void addFiles([...e.dataTransfer.files]); }}>
                {offerHere && (
                  <button type="button" className="ask-here" onClick={() => { setHereOn(true); box.current?.focus(); }}>
                    {t("ask.addHere", { name: offerHere.label || t("ask.unnamed") })}
                  </button>
                )}
                {quote && (
                  <figure className="ask-quote" aria-label={t("ask.quote")}>
                    <blockquote>{quote}</blockquote>
                    <button type="button" className="icon-only" aria-label={t("ask.unquote")} title={t("ask.unquote")}
                      onClick={() => { setQuote(null); box.current?.focus(); }}>×</button>
                  </figure>
                )}
                {onHere && placeHere?.selectedNote && <p className="ask-selected muted">{placeHere.selectedNote}</p>}
                {(asked.length > 0 || files.length > 0) && (
                  <div className="ask-box-tags">
                    {asked.length > 0 && (
                      <ul className="ask-named" aria-label={t("ask.named")}>
                        {asked.map((n) => (
                          <li key={n.id} className="ask-named-tag">
                            <span>{n.label || t("ask.unnamed")}</span>
                            <button type="button" className="icon-only" aria-label={t("ask.unname", { name: n.label })}
                              onClick={() => { if (n === hereTag) { setHereOn(false); box.current?.focus(); } else setNamed(named.filter((x) => x.id !== n.id)); }}>×</button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {files.length > 0 && (
                      <ul className="agent-context ask-files" aria-label={t("ai.attachments")}>
                        {files.map((f, i) => (
                          <li key={`${i}-${f.attachment.name}`} className="agent-context-file">
                            {f.preview ? <img src={f.preview} alt="" /> : <span className="agent-file-icon" aria-hidden>{f.attachment.kind === "pdf" ? "PDF" : "TXT"}</span>}
                            <span className="agent-file-name">{f.attachment.name}</span>
                            <button type="button" aria-label={t("ai.removeOf", { name: f.attachment.name })} onClick={() => dropFile(i)}>×</button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <textarea ref={box} aria-label={t("ask.question")} placeholder={reviewDay ? t("review.placeholder") : t("ask.placeholder")} value={text} maxLength={AGENT_MAX_MESSAGE}
                  onChange={(e) => { setText(e.target.value); lookAtCaret(e.target); }} onKeyDown={onKeyDown}
                  onSelect={(e) => lookAtCaret(e.currentTarget)} onBlur={() => setAsking(null)}
                  onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void addFiles([...e.clipboardData.files]); } }}
                  rows={2} aria-autocomplete="list" />
                <div className="ask-box-bar">
                  {!reviewDay && <button type="button" className="icon-only sm ask-web" aria-label={t("ask.web")} aria-pressed={webOn}
                    title={webOn ? t("ask.webOn") : t("ask.webOff")} onClick={pressWeb}><GlobeIcon /></button>}
                  {reviewDay ? <span className="ask-scope-room" /> : <button ref={scopeButton} type="button" className="ask-scope-button" aria-expanded={scopeOpen} aria-controls={scopeOpen ? "ask-scope-pop" : undefined} disabled={!sources}
                    onClick={() => setScopeOpen(!scopeOpen)}>
                    <FolderIcon /><span className="ask-scope-text">{t("ask.scopeLine", { scope: scopeLine })}</span><Down />
                  </button>}
                  <button type="button" className="icon-only sm" aria-label={t("ai.addFile")} title={t("ai.addFileHint")}
                    disabled={reading || files.length >= WRITE_MAX_ATTACHMENTS} onClick={() => fileInput.current?.click()}><ClipIcon /></button>
                  <input ref={fileInput} type="file" multiple hidden aria-label={t("ai.pickFiles")}
                    accept="image/*,application/pdf,.pdf,text/*,.md,.markdown,.txt,.csv,.tsv,.json"
                    onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
                  {(reading || sending || placePending) && <span className="ask-box-state muted" role="status">{reading ? t("ai.reading") : sending ? t("ai.sending") : t("ask.placeLoading")}</span>}
                  {agent.running ? (
                    <button type="button" className="ask-send" aria-label={t("ai.stop")} title={t("ai.stop")}
                      onClick={() => { const r = agent.jobs.find((j) => j.status === "running"); if (r) void act(() => agent.stop(r.id)); }}><StopIcon /></button>
                  ) : (
                    <button type="submit" className="primary ask-send" aria-label={t("ask.send")} title={t("ask.send")} disabled={!text.trim() || sending || reading || placePending}><SendIcon /></button>
                  )}
                </div>
              </div>
            </form>
          )}
        </main>
        {asking && box.current && (
          <MentionMenu ref={menu} query={asking.query} spaceId="" container={dialog.current}
            position={{ left: box.current.getBoundingClientRect().left, bottom: window.innerHeight - box.current.getBoundingClientRect().top + 4 }}
            onPick={pickNamed} onClose={() => { dismissed.current = asking.from; setAsking(null); }} />
        )}
      </div>
      {picking && sources && <ScopeDialog within={within} sources={sources} onDone={setWithin} onClose={() => setPicking(false)} />}
      {sheet && <SourceSheet {...sheet} onOpen={(href) => { setSheet(null); go(href); }} onClose={() => setSheet(null)} />}
      {toast && (
        <div ref={leaving} className="toast" role="status">
          <span>{toast.text}</span>
          {toast.href && <Link href={toast.href} onClick={onClose}>{t("ask.openNote")}</Link>}
        </div>
      )}
    </dialog>
  );
}

/** 和 AI 一起做: the first message, as it is written for the owner */
const todoFirst = (text: string) => t("ask.todoFirst", { text: text.replace(/[。.]+$/, "") });

/** where an article or board is opened */
const placeHref = (on: { scope: AgentScope; scopeId: string }) => `${on.scope === "article" ? "/read/" : "/s/"}${encodeURIComponent(on.scopeId)}`;

const HistoryIcon = () => <svg {...iconProps}><path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" /></svg>;
const PlusIcon = () => <svg {...iconProps}><path d="M10 4v12M4 10h12" /></svg>;
const CloseIcon = () => <svg {...iconProps}><path d="m5 5 10 10M15 5 5 15" /></svg>;

/** a source in a sheet from the bottom (a phone): its number, name, kind and where, what it says, and 打開整篇 */
function SourceSheet({ n, name, summary, onOpen, onClose }: { n?: number; name?: string; summary: ElementSummary; onOpen(href: string): void; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const place = useBookPlace(summary, name);
  const lines = sourceLines(summary);
  const href = place && summary.status === "ok" && summary.kind === "book"
    ? `/books/${encodeURIComponent(summary.bookId)}?part=${place.n}`
    : summary.status === "ok" ? targetHref(summaryTarget(summary)) : "";
  return (
    <dialog ref={dialogLeaves} className="modal ask-sheet" aria-label={t("ask.sourceSheet")} {...{ closedby: "any" }} onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div className="ask-sheet-body">
        <span className="ask-sheet-grip" aria-hidden="true" />
        <header className="ask-sheet-head">
          {n !== undefined && <span className="ask-source-n" aria-hidden="true">{n}</span>}
          <h2>{name || lines?.where}</h2>
          <button type="button" className="icon-only" aria-label={t("ui.close")} onClick={() => dialog.current?.close()}>×</button>
        </header>
        {lines && <p className="ask-sheet-where muted">{lines.kind} · {place?.label ?? lines.where}</p>}
        {lines?.words && <p className="ask-sheet-words">{lines.words}</p>}
        <a className="button-link primary ask-sheet-open" href={href} onClick={(e) => { e.preventDefault(); onOpen(href); }}>
          {!place ? t("ask.openWhole") : place.unit === "page" ? t("ask.openPage") : t("ask.openChapter")}
        </a>
      </div>
    </dialog>
  );
}

/**
 * the chapter or page a citation of a book names (「書名 · 章名」, 「書名 p.12」), found in the book's contents
 * (ask/book-place.ts); null while they are read, or when it names none
 */
function useBookPlace(summary: ElementSummary, name: string | undefined): BookPlace | null {
  const bookId = summary.status === "ok" && summary.kind === "book" && summary.id === summary.bookId ? summary.bookId : null;
  const [place, setPlace] = useState<BookPlace | null>(null);
  useEffect(() => {
    setPlace(null);
    if (!bookId || !name) return;
    let live = true;
    api.ebookContents(bookId).then((book) => { if (live) setPlace(bookPlace(name, book) ?? null); }, () => {});
    return () => { live = false; };
  }, [bookId, name]);
  return place;
}

/** what kind a source is, and where it is, as its card says it */
function sourceLines(s: ElementSummary | undefined): { kind: string; where: string; words: string } | null {
  if (!s || s.status !== "ok") return null;
  if (s.kind === "article") return { kind: t("ask.kindArticle"), where: s.folderPath || t("ask.uncategorized"), words: s.excerpt ?? "" };
  if (s.kind === "book") return { kind: t("ask.kindBook"), where: s.label, words: "" };
  if (s.kind === "highlight") return { kind: t("ask.kindHighlight"), where: s.label, words: s.quote };
  if (s.kind === "space") return { kind: t("ask.kindSpace"), where: s.label, words: "" };
  return { kind: t("ask.kindCard"), where: s.spaceName, words: s.label };
}

/**
 * one question and its answer: what it looked at, the answer with its citations, its sources, 存成筆記 and 複製. `names`
 * (a day's review): what it mentions is named in its sentence, so it has no numbers and no list of them
 */
function Answer({ job, names = false, onOpen, onStop, onSave, onCopy, onLeave, children }: { job: AgentJob; names?: boolean; onOpen(id: string, cite?: Citation): void; onLeave(): void; onStop(): void; onSave?: () => void; onCopy(): void; children?: ReactNode }) {
  const cites = useMemo(() => citationsOf(job.reply), [job.reply]);
  const math = useMathRenderer(job.reply);
  const html = useMemo(() => previewHtml(renderMarkdown(job.reply, names ? nameView : citeView(cites), undefined, math)), [job.reply, cites, math, names]);
  const counts = stepCounts(job.steps);
  const looked = counts.searched + counts.read + counts.web;
  /** a review's message that only wrote its note and offered todos says that, not that it looked at nothing */
  const did = job.steps.filter((s) => (s.tool === "save_review_note" || s.tool === "propose_todos") && s.ok).map((s) => s.summary).join(t("ui.listSep"));
  const [card, setCard] = useState<{ id: string; x: number; y: number } | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => mentionResolver.subscribe(() => redraw((n) => n + 1)), []);
  // each source looked up once the answer is there, for its card
  useEffect(() => { for (const c of cites) mentionResolver.get(c.id); }, [cites]);

  const citeOf = (e: { target: EventTarget }) => (e.target as Element).closest?.("a.ask-cite, a.ask-name") as HTMLElement | null;
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setCard({ id: el.dataset.mention!, x: r.left, y: r.bottom });
  };
  const onClick = (e: ReactMouseEvent) => {
    const a = citeOf(e) ?? (e.target as Element).closest?.("a.mention") as HTMLElement | null;
    if (!a?.dataset.mention) return;
    e.preventDefault();
    setCard(null);
    onOpen(a.dataset.mention, cites.find((c) => c.id === a.dataset.mention));
  };
  // citations are links a keyboard reaches, and opens with Enter
  const reply = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const a of reply.current?.querySelectorAll<HTMLElement>("a.mention") ?? []) {
      a.tabIndex = 0;
      a.setAttribute("role", "link");
      const c = cites.find((x) => x.id === a.dataset.mention);
      if (c && !names) a.setAttribute("aria-label", t("ask.citeLabel", { n: c.n, name: c.label }));
    }
  }, [html]);
  const usage = usageLine(job);
  const lines = card ? sourceLines(mentionResolver.get(card.id)) : null;
  const cardCite = card ? cites.find((c) => c.id === card.id) : undefined;

  return (
    <li className={`ask-message status-${job.status}`} data-job={job.id}>
      <AskSaid job={job} />
      {job.steps.length > 0 && (
        <details className="ask-steps">
          <summary>{looked === 0 && did ? did : <>{t("ask.looked", { searched: counts.searched, read: counts.read })}{counts.web > 0 && t("ask.lookedWeb", { n: counts.web })}</>}</summary>
          <ul>{job.steps.map((s, i) => <li key={i} className={s.ok ? "ok" : "failed"}>{s.ok ? "✓" : "✗"} {s.summary}</li>)}</ul>
        </details>
      )}
      {job.reply && (
        <div ref={reply} className="ask-reply article-body" dangerouslySetInnerHTML={{ __html: html }} onClick={onClick}
          onKeyDown={(e) => { if (e.key === "Enter" && citeOf(e)) onClick(e as unknown as ReactMouseEvent); }}
          onPointerOver={(e) => { const a = citeOf(e); if (a) show(a); }}
          onPointerOut={(e) => { if (citeOf(e)) setCard(null); }}
          onFocus={(e: FocusEvent) => { const a = citeOf(e); if (a) show(a); }}
          onBlur={() => setCard(null)} />
      )}
      {card && cardCite && (
        <div className="ask-card" role="tooltip" style={{ left: card.x, top: card.y }}>
          <span className="ask-card-where">{lines ? `${lines.kind} · ${lines.where}` : cardCite.label}</span>
          {lines?.words && <span className="ask-card-words">{lines.words}</span>}
          <span className="ask-card-hint">{t("ask.openHint")}</span>
        </div>
      )}
      {job.status === "running" && (
        <div className="ask-running" role="status"><span>{t("ask.working")}</span><button type="button" className="sm" onClick={onStop}>{t("ai.stop")}</button></div>
      )}
      {job.status === "failed" && (
        <div className="error job-failed">
          <p>{FAILURES[job.error ?? "error"]}{job.error === "invalid_key" && <Link href="/settings/ai" className="button-link sm" onClick={onLeave}>{t("reader.toSettings")}</Link>}</p>
          {/* the provider's own words: for whoever wants them, not in the way of what to do */}
          {job.detail && <details className="job-detail"><summary>{t("ai.detailMore")}</summary><code>{job.detail}</code></details>}
        </div>
      )}
      {job.status === "stopped" && <p className="empty-note">{job.proposal?.status === "pending" ? t("ai.stoppedProposed") : job.changes.length ? t("ai.stoppedKept") : t("ai.stopped")}</p>}
      {job.limited && <p className="empty-note">{t("ai.outOfSteps")}</p>}
      {children}
      {!names && cites.length > 0 && job.status !== "running" && <Sources cites={cites} onOpen={onOpen} />}
      {job.reply && job.status !== "running" && (
        <div className="ask-actions">
          {onSave && <button type="button" className="sm primary" onClick={onSave}>{t("ask.saveNote")}</button>}
          <button type="button" className="sm" onClick={onCopy}>{t("ask.copy")}</button>
        </div>
      )}
      {usage && <p className="ask-usage">{usage}</p>}
    </li>
  );
}

/** the answer's sources, numbered as its citations: the same things, for whoever does not hover */
function Sources({ cites, onOpen }: { cites: Citation[]; onOpen(id: string, cite?: Citation): void }) {
  return (
    <ol className="ask-sources" aria-label={t("ask.sourcesHeading")}>
      {cites.map((c) => {
        const lines = sourceLines(mentionResolver.get(c.id));
        return (
          <li key={c.id}>
            <button type="button" className="ask-source" onClick={() => onOpen(c.id, c)}>
              <span className="ask-source-n" aria-hidden="true">{c.n}</span>
              <span className="ask-source-name">{c.label || lines?.where}</span>
              {lines && <span className="ask-source-kind">{lines.kind}</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** the owner's question, with what it named as tags and what came with it */
function AskSaid({ job }: { job: AgentJob }) {
  // a change proposed from outside (the connector, the CLI): said as whose it is, not as a question
  if (job.source) return <div className="ask-said"><p className="muted">{t("ai.outsideSaid", { who: job.source })}</p></div>;
  const { said: words, named } = splitNamed(job.text);
  const { said, quote } = splitQuote(words);
  return (
    <div className="ask-said">
      {quote && <figure className="ask-quote" aria-label={t("ask.quote")}><blockquote>{quote}</blockquote></figure>}
      <p>{said}</p>
      {named.length > 0 && (
        <ul className="ask-named" aria-label={t("ask.named")}>
          {named.map((n) => <li key={n.id} className="ask-named-tag"><span>{n.label || t("ask.unnamed")}</span></li>)}
        </ul>
      )}
      {job.files > 0 && <p className="muted ask-said-files">{t("ai.attachedN", { n: job.files })}</p>}
      {job.webSearch && <p className="ask-said-web"><GlobeIcon size={14} />{t("ask.web")}</p>}
    </div>
  );
}
