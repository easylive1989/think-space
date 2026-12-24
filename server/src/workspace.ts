import { reserveUpload } from "./http/quota";
import { createAgentAttachments } from "./infrastructure/files/agent-attachments";
import { createDroppedFiles } from "./infrastructure/files/dropped-files";
import type { AgentModel } from "./application/agent-model";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import type Database from "better-sqlite3";
import type { Config } from "./config";
import { openDb } from "./db/open";
import { createServices } from "./services";
import type { Translator } from "./application/translator";
import type { BriefWriter } from "./application/brief-writer";
import type { SpeechToText } from "./application/speech-to-text";
import type { TranscriptOrganizer } from "./application/transcript-organizer";
import type { PageReader } from "./application/page-reader";
import type { FeedReader } from "./application/feed-reader";
import { createWebAudioSource } from "./infrastructure/audio/web-audio-source";
import { createRelationsReader } from "./infrastructure/sqlite/relations";
import { createSearcher } from "./search/search";
import { createCardWall } from "./infrastructure/sqlite/card-wall";
import { createFileStore } from "./files/file-store";
import { createDiskVideoFiles } from "./infrastructure/files/video-files";
import { createDiskHtmlPageFiles } from "./infrastructure/files/html-page-files";
import { createDiskPdfFiles } from "./infrastructure/files/pdf-files";
import { createCoverImages, createDiskEbookFiles } from "./infrastructure/files/ebook-files";
import { createBookTexts } from "./infrastructure/books/ebook-texts";
import { createAiImages } from "./infrastructure/files/ai-images";
import { createApp, type AppDeps, type AppEnv } from "./http/app";
import { createSessionEpochs } from "./infrastructure/sqlite/session-epoch";
import { createR2ObjectStore } from "./infrastructure/backup/r2-object-store";
import { createR2FileRecovery } from "./infrastructure/backup/r2-file-recovery";
import { createDiskLocalFiles } from "./infrastructure/backup/local-files";
import { accountLitestreamEnv, createDatabaseCopies, restoreAccountDatabase } from "./infrastructure/backup/database-copies";
import { accountObjectStore } from "./infrastructure/backup/account-object-store";
import { R2_FREE_BYTES } from "./domain/backup";
import { PRIMARY_ACCOUNT_ID, type Account } from "./domain/account";
import type { LoginService } from "./application/login-service";
import type { TranscriptionLine } from "./application/transcription-service";
import type { ImageMaker } from "./application/image-maker";
import type { BookmarkReader } from "./application/bookmark-service";

/** what every account's workspace shares: the configuration and the clients of the outside world (they keep no data) */
export interface WorkspaceShared {
  config: Config;
  /** true once the server is shutting down: long background work stops between steps */
  stopping: () => boolean;
  pageReader: PageReader;
  feedReader: FeedReader;
  bookmarkReader: BookmarkReader;
  translators: Translator[];
  /** who writes AI 簡介, one a provider */
  briefWriters: BriefWriter[];
  /** who draws 文章 AI's pictures */
  imageMakers: ImageMaker[];
  /** AI 生成's models, one a provider */
  agentModels: AgentModel[];
  speech: SpeechToText;
  organizers: TranscriptOrganizer[];
  /** another address for R2, for tests */
  r2Endpoint?: string;
  /** Google 登入: every account signs in through it */
  login?: LoginService;
  /** an account's disk quota (null: none); absent: no quotas */
  quotaOf?: (accountId: string) => number | null;
  /** podcast episodes are transcribed one at a time on the whole site (多帳號 Task 6) */
  transcriptionLine?: TranscriptionLine;
}

/** one account's database, the use cases on it and its app (多帳號: every account has its own) */
export interface Workspace {
  account: Account;
  deps: AppDeps;
  app: Hono<AppEnv>;
  /** true when this account is backed up to R2 (R2 configured) */
  backedUp: boolean;
  /** true when the database answers */
  healthy(): boolean;
  /** what the account takes on disk, in bytes: its images, books, videos, 互動頁 and PDFs, and its database (多帳號 Tasks 5, 6) */
  usage(): number;
  close(): void;
}

/**
 * opens another account's workspace (多帳號 Task 4): a database that is not on disk comes back from its backup first
 * (the entrypoint restores the primary account's), beside the server, so other accounts' requests go on meanwhile. A
 * failed restore rejects, so the account is not opened empty over a backup that is there; and one whose database was
 * made before (Account.dbMadeAt) and has no backup to come back from is not made again empty either: its data is
 * somewhere, and Paul restores it by hand (docs/deploy.md)
 */
export async function openWorkspace(account: Account, shared: WorkspaceShared): Promise<Workspace> {
  const { config } = shared;
  if (account.id !== PRIMARY_ACCOUNT_ID && account.dbPath !== ":memory:" && !existsSync(account.dbPath)) {
    const restored = config.backup && config.litestreamAccountConfig
      ? await restoreAccountDatabase({ accountId: account.id, dbPath: account.dbPath, litestreamConfig: config.litestreamAccountConfig })
      : "none";
    if (restored === "none" && account.dbMadeAt !== null) {
      throw new Error(`account ${account.id}: its database is not on disk and there is no backup of it (restore it by hand)`);
    }
  }
  return createWorkspace(account, shared);
}

/** opens the account's database (made, with its folders, if new) and puts its services and app together */
export function createWorkspace(account: Account, shared: WorkspaceShared): Workspace {
  if (account.dbPath !== ":memory:") mkdirSync(dirname(account.dbPath), { recursive: true });
  const db: Database.Database = openDb(account.dbPath);
  try {
    return assemble(account, shared, db);
  } catch (err) {
    // half put together: nothing holds the database open
    db.close();
    throw err;
  }
}

function assemble(account: Account, shared: WorkspaceShared, db: Database.Database): Workspace {
  const { config } = shared;
  const primary = account.id === PRIMARY_ACCOUNT_ID;
  const filesDir = account.filesDir;
  const relations = createRelationsReader(db);
  const files = createFileStore(db, { dir: filesDir, now: Date.now });
  const bookFiles = createDiskEbookFiles(join(filesDir, "books"));
  const videoFiles = createDiskVideoFiles(join(filesDir, "videos"));
  const pageFiles = createDiskHtmlPageFiles(join(filesDir, "pages"));
  const pdfFiles = createDiskPdfFiles(join(filesDir, "pdfs"));
  // the backup to R2 beside Litestream (docs/superpowers/specs/2026-11-04-r2-backup-design.md); every other account
  // has its part of the bucket under accounts/<id>/, laid out the same (多帳號 Task 4; account-object-store.ts)
  const bucket = config.backup ? createR2ObjectStore(config.backup, { endpoint: shared.r2Endpoint }) : null;
  const objects = bucket && (primary ? bucket : accountObjectStore(bucket, account.id));
  const r2Recovery = objects ? createR2FileRecovery({ db, objects, files, bookFiles, videoFiles, pageFiles, pdfFiles }) : null;
  const backup = objects ? {
    objects, files: createDiskLocalFiles(db, filesDir),
    copies: createDatabaseCopies(primary
      ? { db, dbPath: account.dbPath, tmpDir: join(filesDir, "tmp"), litestreamConfig: config.litestreamConfig }
      : { db, dbPath: account.dbPath, tmpDir: join(filesDir, "tmp"), litestreamConfig: config.litestreamAccountConfig,
        litestreamEnv: accountLitestreamEnv(account.id, account.dbPath) }),
  } : undefined;
  const sessions = createSessionEpochs(db);
  const healthy = () => db.prepare("SELECT 1 AS ok").get() !== undefined;
  const stored = db.prepare<[], { bytes: number }>(`SELECT
    (SELECT COALESCE(SUM(bytes), 0) FROM files) + (SELECT COALESCE(SUM(bytes), 0) FROM books) + (SELECT COALESCE(SUM(bytes), 0) FROM videos)
    + (SELECT COALESCE(SUM(bytes), 0) FROM html_pages) + (SELECT COALESCE(SUM(bytes), 0) FROM agent_files)
    + (SELECT COALESCE(SUM(bytes), 0) FROM pdf_files)
    AS bytes`);
  const usage = () => {
    let bytes = stored.get()!.bytes;
    if (account.dbPath !== ":memory:") {
      for (const path of [account.dbPath, `${account.dbPath}-wal`]) bytes += statSync(path, { throwIfNoEntry: false })?.size ?? 0;
    }
    return bytes;
  };
  const quota: AppDeps["quota"] = shared.quotaOf && { limit: () => shared.quotaOf!(account.id), used: usage };
  const deps: AppDeps = {
    services: createServices(db, {
      sessions,
      stopping: shared.stopping,
      now: Date.now, newId: randomUUID, pageReader: shared.pageReader, feedReader: shared.feedReader, bookmarkReader: shared.bookmarkReader,
      books: {
        files: bookFiles, covers: createCoverImages(files),
        // a book's words, read out of its file when the CLI or the connector asks (a missing file comes back from R2)
        texts: createBookTexts(join(filesDir, "books"), r2Recovery ? (id) => r2Recovery.book(id) : undefined),
      },
      videos: videoFiles,
      htmlPages: pageFiles,
      pdfs: pdfFiles,
      aiImages: createAiImages(files),
      translators: shared.translators,
      briefWriters: shared.briefWriters,
      imageMakers: shared.imageMakers,
      agentModels: shared.agentModels,
      // a picture AI 生成 keeps counts against the account's quota, as an upload does
      reserve: (bytes) => reserveUpload(quota, bytes),
      // what is attached to an AI message stays with its thread (FILES_DIR/attachments; R2 like an image)
      agentAttachments: createAgentAttachments(db, join(filesDir, "attachments"), objects),
      droppedFiles: createDroppedFiles(db, filesDir, !!objects),
      imageMeta: (id) => files.meta(id),
      speech: shared.speech,
      // an episode's audio waits here while it is transcribed, and is removed after (and as the server starts)
      audio: createWebAudioSource({ dir: join(filesDir, "tmp"), allowPrivate: config.importAllowPrivate }),
      organizers: shared.organizers,
      transcriptionLine: shared.transcriptionLine,
      backup,
      // R2's free 10 GB is Paul's bill: the other accounts see their own usage alone
      backupUsageLimit: primary ? R2_FREE_BYTES : null,
    }),
    relations, search: createSearcher(db, relations), cards: createCardWall(db, relations), files, config, now: Date.now,
    sessions,
    checkHealth: healthy,
    account: { id: account.id, primary },
    login: shared.login,
    quota,
  };
  // a file missing from disk comes back from R2
  if (r2Recovery) {
    deps.recoverFile = (id) => r2Recovery.image(id);
    deps.recoverBookFile = (id) => r2Recovery.book(id);
    deps.recoverVideoFile = (id) => r2Recovery.video(id);
    deps.recoverPageFile = (id) => r2Recovery.page(id);
    deps.recoverPdfFile = (id) => r2Recovery.pdf(id);
  }
  return { account, deps, app: createApp(deps), backedUp: !!backup, healthy, usage, close: () => db.close() };
}
