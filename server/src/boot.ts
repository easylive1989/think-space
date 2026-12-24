import { dropStoredAiKeysAt } from "./db/stored-keys-file";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import type { Config } from "./config";
import type { Translator } from "./application/translator";
import { createGroqSpeech } from "./infrastructure/ai/groq-speech";
import { createOpenAiSpeech } from "./infrastructure/ai/openai-speech";
import { routedSpeech } from "./application/speech-to-text";
import { createClaudeOrganizer } from "./infrastructure/ai/claude-organizer";
import { createClaudeTranslator } from "./infrastructure/ai/claude-translator";
import { chatBriefWriter, chatOrganizer, chatTranslator } from "./infrastructure/ai/chat";
import { createClaudeBriefWriter } from "./infrastructure/ai/claude-brief";
import { createCloudflareImageMaker } from "./infrastructure/ai/cloudflare-image";
import { createOpenAiImageMaker } from "./infrastructure/ai/openai-image";
import { createOpenAiChat } from "./infrastructure/ai/openai-chat";
import { createClaudeAgent } from "./infrastructure/ai/claude-agent";
import { createOpenAiAgent } from "./infrastructure/ai/openai-agent";
import { createWebBookmarkReader, createWebPageReader } from "./infrastructure/web/page-reader";
import { createWebFeedReader } from "./infrastructure/web/feed-reader";
import { createSite } from "./http/site";
import { openAccountsDb } from "./db/accounts-schema";
import { createSqliteAccountRepository } from "./infrastructure/sqlite/account-repository";
import { createAccountDirectory } from "./application/account-directory";
import { createTranscriptionLine } from "./application/transcription-service";
import { isAccountId, PRIMARY_ACCOUNT_ID, type Account } from "./domain/account";
import { DEFAULT_QUOTA_BYTES } from "@think/shared";
import { createWorkspace, openWorkspace, type Workspace, type WorkspaceShared } from "./workspace";
import { createLoginService } from "./application/login-service";
import { createGoogleSignIn } from "./infrastructure/google/google-sign-in";

export interface RunningServer {
  /** the port actually listened on (0 in the config picks a free one) */
  port: number;
  /** stops new connections and the scheduled tasks, then closes the databases (every account's and accounts.db) */
  shutdown(): Promise<void>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** runs fn every ms without overlapping runs; a failed run is logged, never thrown. stop() waits for a running one */
export function safeInterval(fn: () => Promise<void>, ms: number, log: (msg: string) => void): () => Promise<void> {
  let running: Promise<void> | null = null;
  const timer = setInterval(() => {
    if (running) return;
    running = fn()
      .catch((err) => log(`scheduled task failed: ${message(err)}`))
      .finally(() => { running = null; });
  }, ms);
  return async () => {
    clearInterval(timer);
    await running;
  };
}

/** the accounts database sits beside the primary account's (DB_PATH): data/accounts.db */
const accountsDbPathOf = (dbPath: string) => (dbPath === ":memory:" ? ":memory:" : join(dirname(dbPath), "accounts.db"));

/** an account whose workspace could not be opened is tried again no sooner than this */
const OPEN_RETRY_MS = 60_000;

/**
 * opens the accounts and each account's database, serves the site (each request goes to its host's account) and
 * starts the scheduled tasks (subscriptions, the connector's clean-up, the backup to R2), which run for every account in turn
 */
export async function startServer(opts: {
  config: Config;
  log?: (msg: string) => void;
  /** how often every RSS subscription is fetched */
  feedRefreshMs?: number;
  /** how often 每日回顧 looks whether yesterday's review is due */
  reviewCheckMs?: number;
  /** how articles are translated: Claude (config.anthropicBaseUrl points it elsewhere, for e2e only) unless given */
  translator?: Translator;
  /** how often queued files are uploaded to R2, and the daily snapshot and check looked at (only with R2 configured) */
  backupFilesMs?: number;
  backupDailyMs?: number;
  /** another address for R2, for tests */
  r2Endpoint?: string;
}): Promise<RunningServer> {
  const { config } = opts;
  const log = opts.log ?? ((m: string) => console.error(m));

  if (config.dbPath !== ":memory:") mkdirSync(dirname(config.dbPath), { recursive: true });
  // 多帳號 (docs/superpowers/specs/2026-11-13-multi-account-design.md): the primary account (Paul's) keeps its
  // database and files where they always were
  const accountsDb = openAccountsDb(accountsDbPathOf(config.dbPath));
  const directory = createAccountDirectory({
    accounts: createSqliteAccountRepository(accountsDb), now: Date.now, transaction: (fn) => accountsDb.transaction(fn)(),
  });
  directory.ensurePrimary({ dbPath: config.dbPath, filesDir: config.filesDir, hosts: config.primaryHosts });
  // other accounts' folders are beside the primary account's database
  const accountsDir = join(dirname(config.dbPath), "accounts");

  let closing = false;
  const chats = [createOpenAiChat({ baseURL: config.openaiBaseUrl ?? undefined })];
  const shared: WorkspaceShared = {
    config, stopping: () => closing, r2Endpoint: opts.r2Endpoint,
    pageReader: createWebPageReader({ allowPrivate: config.importAllowPrivate }),
    feedReader: createWebFeedReader({ allowPrivate: config.importAllowPrivate }),
    bookmarkReader: createWebBookmarkReader({ allowPrivate: config.importAllowPrivate }),
    // every provider of AI 翻譯 and 白板 AI (config's base URLs point them at the e2e's fakes, outside production only)
    translators: opts.translator ? [opts.translator] : [createClaudeTranslator({ baseURL: config.anthropicBaseUrl ?? undefined }), ...chats.map(chatTranslator)],
    briefWriters: [createClaudeBriefWriter({ baseURL: config.anthropicBaseUrl ?? undefined }), ...chats.map(chatBriefWriter)],
    imageMakers: [createOpenAiImageMaker({ baseURL: config.openaiBaseUrl ?? undefined }), createCloudflareImageMaker({ baseURL: config.cloudflareBaseUrl ?? undefined })],
    agentModels: [createClaudeAgent({ baseURL: config.anthropicBaseUrl ?? undefined }), createOpenAiAgent({ baseURL: config.openaiBaseUrl ?? undefined })],
    speech: routedSpeech({
      groq: createGroqSpeech({ baseURL: config.groqBaseUrl ?? undefined }),
      openai: createOpenAiSpeech({ baseURL: config.openaiBaseUrl ?? undefined }),
    }),
    organizers: [createClaudeOrganizer({ baseURL: config.anthropicBaseUrl ?? undefined }), ...chats.map(chatOrganizer)],
    // Google 登入 (config's base URL points it at the e2e's fake, outside production only)
    // the owner's disk quota is QUOTA_BYTES (none when it is not set); another account's (none can be made any
    // more, 2026-12-09) is its own or the default. One podcast episode at a time on the site
    quotaOf: (accountId) => {
      if (accountId === PRIMARY_ACCOUNT_ID) return config.quotaBytes;
      const account = directory.get(accountId);
      return account ? account.quotaBytes ?? DEFAULT_QUOTA_BYTES : null;
    },
    transcriptionLine: createTranscriptionLine(),
    login: createLoginService({
      directory, now: Date.now, ownerEmail: config.ownerEmail,
      google: config.google ? createGoogleSignIn({ ...config.google, baseURL: config.googleBaseUrl ?? undefined }) : null,
    }),
  };
  // every active account's workspace (a few dozen databases are cheap to keep open). The primary account's opens now
  // and must, as before accounts. Another account's opens beside the server (its restore from R2 may take minutes), and
  // its requests wait for it, nobody else's; one that cannot open is logged, its host answers 500, and it is tried
  // again a minute later at the soonest
  const workspaces = new Map<string, Workspace>();
  const opening = new Map<string, Promise<Workspace>>();
  const failedAt = new Map<string, number>();
  const workspaceOf = (account: Account): Workspace | Promise<Workspace> => {
    const open = workspaces.get(account.id);
    if (open) return open;
    const pending = opening.get(account.id);
    if (pending) return pending;
    const failed = failedAt.get(account.id);
    if (failed !== undefined && Date.now() - failed < OPEN_RETRY_MS) {
      return Promise.reject(new Error(`account ${account.id} could not be opened a moment ago`));
    }
    const opened = (async () => {
      // its folders are where its id says, under accounts/ (where Litestream watches), whatever accounts.db remembers
      if (!isAccountId(account.id)) throw new Error(`not an account id: ${account.id}`);
      const located = { ...account, dbPath: join(accountsDir, account.id, "think.db"), filesDir: join(accountsDir, account.id, "files") };
      const ws = await openWorkspace(located, shared);
      if (closing) { ws.close(); throw new Error("the server is shutting down"); }
      workspaces.set(account.id, ws);
      directory.dbMade(account.id);
      return ws;
    })();
    opening.set(account.id, opened);
    opened.then(() => {
      opening.delete(account.id);
      failedAt.delete(account.id);
    }, (err: unknown) => {
      opening.delete(account.id);
      failedAt.set(account.id, Date.now());
      log(`account ${account.id} could not be opened: ${message(err)}`);
    });
    return opened;
  };
  // a disabled account is never opened, so the AI keys its database kept before 2026-11-18 are deleted here
  for (const account of directory.all()) {
    if (account.status !== "disabled" || account.id === PRIMARY_ACCOUNT_ID || !isAccountId(account.id)) continue;
    dropStoredAiKeysAt(join(accountsDir, account.id, "think.db"), log);
  }
  const primaryAccount = directory.get(PRIMARY_ACCOUNT_ID)!;
  const primaryWorkspace = createWorkspace(primaryAccount, shared);
  workspaces.set(PRIMARY_ACCOUNT_ID, primaryWorkspace);
  for (const account of directory.active()) {
    if (account.id !== PRIMARY_ACCOUNT_ID) Promise.resolve(workspaceOf(account)).catch(() => { /* logged */ });
  }
  if (config.primaryHosts.length === 0 && directory.active().some((a) => a.id !== PRIMARY_ACCOUNT_ID)) {
    log("PRIMARY_HOSTS is not set: the primary account answers every host no account has (set it before opening the site to others)");
  }

  // behind a proxy without TRUST_PROXY every visitor has the proxy's address, so anyone's wrong guesses lock the owner
  // out: said once, and only said, as without a proxy a visitor can send the header too
  let toldOfProxy = config.trustProxy;
  const site = createSite({
    onForwarded: () => {
      if (toldOfProxy) return;
      toldOfProxy = true;
      log("a request came with X-Forwarded-For but TRUST_PROXY is not true: if a reverse proxy is in front, set TRUST_PROXY=true, or all visitors share one limit on wrong passwords and tokens");
    },
    appFor: (host) => {
      const account = directory.forHost(host);
      if (!account) return undefined;
      const ws = workspaceOf(account);
      return ws instanceof Promise ? ws.then((w) => w.app) : ws.app;
    },
    // one other account's broken database does not make the server unhealthy (a restart or a rollback for everyone)
    checkHealth: () => accountsDb.prepare("SELECT 1 AS ok").get() !== undefined && primaryWorkspace.healthy(),
  });
  const server = serve({ fetch: site.fetch, port: config.port });
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;

  /** runs the task for every active account in turn; one account's failure is logged and the others still run */
  const forEachAccount = (task: (ws: Workspace) => Promise<void> | void, only: (ws: Workspace) => boolean = () => true) => async () => {
    for (const account of directory.active()) {
      if (closing) return;
      try {
        const ws = await workspaceOf(account);
        if (only(ws)) await task(ws);
      } catch (err) {
        log(`scheduled task failed for account ${account.id}: ${message(err)}`);
      }
    }
  };

  // subscriptions are fetched in the background
  const stopFeeds = safeInterval(forEachAccount(async (ws) => {
    await ws.deps.services.feeds.refreshAll({ stop: () => closing });
  }), opts.feedRefreshMs ?? 30 * 60_000, log);
  // the Claude connector: codes past their minute, connections that ended, clients that never got one
  const stopPrune = safeInterval(forEachAccount((ws) => {
    ws.deps.services.oauth.prune();
    // the trash: what has been in it for 30 days goes for good, with the files only it used
    ws.deps.services.trash.expire();
    // images and videos nothing uses: marked once a day, removed for good 30 days on
    ws.deps.services.unusedFiles.check();
  }), 60 * 60_000, log);
  // 每日回顧: from 5:00 (Taipei) yesterday's review goes to the inbox, once (also after the server was down at 5:00)
  const stopReviews = safeInterval(forEachAccount((ws) => ws.deps.services.reviews.makeDue()), opts.reviewCheckMs ?? 10 * 60_000, log);

  // uploads stop between files, and the check stops waiting for Litestream, as the server shuts down
  const backupAbort = new AbortController();
  const backedUp = (ws: Workspace) => ws.backedUp;
  const stopBackup = config.backup ? [
    safeInterval(forEachAccount((ws) => ws.deps.services.backup.uploadFiles({ signal: backupAbort.signal }), backedUp), opts.backupFilesMs ?? 30_000, log),
    safeInterval(forEachAccount((ws) => ws.deps.services.backup.daily({ signal: backupAbort.signal }), backedUp), opts.backupDailyMs ?? 10 * 60_000, log),
  ] : [];

  return {
    port,
    async shutdown() {
      // refreshing every subscription stops between feeds, but may take a while
      closing = true;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await stopFeeds();
      await stopPrune();
      await stopReviews();
      backupAbort.abort();
      for (const stop of stopBackup) await stop();
      // an account still opening closes itself as it is done (closing is set)
      await Promise.allSettled(opening.values());
      for (const ws of workspaces.values()) ws.close();
      accountsDb.close();
    },
  };
}
