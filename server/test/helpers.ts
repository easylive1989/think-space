import { reserveUpload } from "../src/http/quota";
import type { AgentModel } from "../src/application/agent-model";
import { createHash } from "node:crypto";
import { openDb } from "../src/db/open";
import type { SpeechToText } from "../src/application/speech-to-text";
import { createServices, type Services } from "../src/services";
import type { PageClipper, PageReader } from "../src/application/page-reader";
import type { FeedReader } from "../src/application/feed-reader";
import type { Translator } from "../src/application/translator";
import type { ImageMaker } from "../src/application/image-maker";
import { createApp } from "../src/http/app";
import { createRelationsReader } from "../src/infrastructure/sqlite/relations";
import { createSearcher } from "../src/search/search";
import { createCardWall } from "../src/infrastructure/sqlite/card-wall";
import { createFileStore, type FileStore } from "../src/files/file-store";
import { createCoverImages, createDiskEbookFiles } from "../src/infrastructure/files/ebook-files";
import { createAiImages } from "../src/infrastructure/files/ai-images";
import { createAgentAttachments } from "../src/infrastructure/files/agent-attachments";
import { createDroppedFiles } from "../src/infrastructure/files/dropped-files";
import { createDiskVideoFiles } from "../src/infrastructure/files/video-files";
import { createDiskPdfFiles } from "../src/infrastructure/files/pdf-files";
import { createDiskHtmlPageFiles } from "../src/infrastructure/files/html-page-files";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** the read-side services every app needs, with images (and books) in a fresh temporary directory */
const readers = (db: ReturnType<typeof openDb>) => {
  const relations = createRelationsReader(db);
  const filesDir = mkdtempSync(join(tmpdir(), "think-files-"));
  const files = createFileStore(db, { dir: filesDir, now: () => 1000 });
  return { relations, search: createSearcher(db, relations), cards: createCardWall(db, relations), files, filesDir, sessions: createSessionEpochs(db) };
};
/** where an app's services keep books: next to its images */
export const bookStorage = (r: { files: FileStore; filesDir: string }) =>
  ({ files: createDiskEbookFiles(join(r.filesDir, "books")), covers: createCoverImages(r.files), texts: createBookTexts(join(r.filesDir, "books")) });
import { createSessionEpochs } from "../src/infrastructure/sqlite/session-epoch";
import { createBookTexts } from "../src/infrastructure/books/ebook-texts";

import type { BookmarkReader } from "../src/application/bookmark-service";
import type { BriefWriter } from "../src/application/brief-writer";

export const PASSWORD = "correct horse battery";
export function makeApp(opts: {
  recoverFile?: (id: string) => Promise<boolean>; webDist?: string; apiToken?: string; pageReader?: PageReader; pageClipper?: PageClipper;
  feedReader?: FeedReader; translator?: Translator; speech?: SpeechToText; imageMakers?: ImageMaker[];
  /** who writes AI 簡介 */
  briefWriters?: BriefWriter[];
  /** AI 生成's models, and its limits */
  agentModels?: AgentModel[]; agentMaxSteps?: number; agentLimitMs?: number;
  /** whose app it is (多帳號): the primary account unless given */
  account?: { id: string; primary: boolean };
  /** the account's disk quota and what it takes (多帳號 Task 6) */
  quota?: { limit(): number | null; used(): number };
  /** false: served over plain http, as in development and e2e */
  cookieSecure?: boolean;
  /** reach this machine for pages and images (IMPORT_ALLOW_PRIVATE) */
  importAllowPrivate?: boolean;
  /** how bookmarks read pages and pictures (文章的書籤) */
  bookmarkReader?: BookmarkReader;
  /** false: the server is reached without a reverse proxy (TRUST_PROXY not set) */
  trustProxy?: boolean;
} = {}) {
  let n = 0;
  const clock = { t: 1000 };
  const db = openDb(":memory:");
  const ids = { now: () => clock.t, newId: () => `s${++n}` };
  const r = readers(db);
  const services = createServices(db, {
    ...ids, sessions: r.sessions, pageReader: opts.pageReader, pageClipper: opts.pageClipper, feedReader: opts.feedReader, bookmarkReader: opts.bookmarkReader, books: bookStorage(r),
    videos: createDiskVideoFiles(join(r.filesDir, "videos")),
    htmlPages: createDiskHtmlPageFiles(join(r.filesDir, "pages")),
    pdfs: createDiskPdfFiles(join(r.filesDir, "pdfs")),
    ...(opts.translator ? { translators: [opts.translator] } : {}), ...(opts.briefWriters ? { briefWriters: opts.briefWriters } : {}), ...(opts.speech ? { speech: opts.speech } : {}),
    imageMakers: opts.imageMakers ?? [], aiImages: createAiImages(r.files),
    agentModels: opts.agentModels ?? [], agentMaxSteps: opts.agentMaxSteps, agentLimitMs: opts.agentLimitMs,
    reserve: (bytes) => reserveUpload(opts.quota, bytes),
    imageMeta: (id) => r.files.meta(id),
    agentAttachments: createAgentAttachments(db, join(r.filesDir, "attachments"), null),
    droppedFiles: createDroppedFiles(db, r.filesDir, false),
  });
  const { filesDir, ...reading } = r;
  const app = createApp({
    services, ...reading, now: () => clock.t,
    config: { ...testConfig, webDist: opts.webDist ?? null, apiToken: opts.apiToken ?? null, cookieSecure: opts.cookieSecure ?? true, importAllowPrivate: opts.importAllowPrivate ?? false, trustProxy: opts.trustProxy ?? true }, recoverFile: opts.recoverFile,
    checkHealth: () => db.prepare("SELECT 1 AS ok").get() !== undefined, account: opts.account, quota: opts.quota,
  });
  return { app, services, clock, files: reading.files, filesDir, db };
}
const testConfig = {
  port: 0, dbPath: ":memory:", filesDir: "/tmp/unused", ownerPassword: PASSWORD as string | null, ownerEmail: null as string | null, quotaBytes: null as number | null, sessionSecret: "z".repeat(32), cookieSecure: true, trustProxy: true, webDist: null, apiToken: null,
  importAllowPrivate: false, anthropicBaseUrl: null, groqBaseUrl: null, openaiBaseUrl: null, cloudflareBaseUrl: null, backup: null, litestreamConfig: null, primaryHosts: [] as string[], google: null, googleBaseUrl: null, litestreamAccountConfig: null,
};

export async function login(app: ReturnType<typeof makeApp>["app"]): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return res.headers.get("set-cookie")!.split(";")[0]!;
}
export const json = (body: unknown, cookie?: string) => ({
  headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});

/** a space's live elements, as the owner opens its canvas ([] for a missing or deleted space) */
export const liveElements = (services: Services, spaceId: string) => services.canvas.open("owner", spaceId)?.elements ?? [];

/** Claude's apps' callback, where the Claude connector's codes go */
export const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export const PKCE_VERIFIER = "q".repeat(64);
export const PKCE_CHALLENGE = createHash("sha256").update(PKCE_VERIFIER).digest("base64url");

/** the Claude connector's whole dance: register, the owner allows, the code is swapped for tokens */
export async function connect(app: ReturnType<typeof makeApp>["app"], o: { allowWrite?: boolean } = {}) {
  const client = await (await app.request("/api/oauth/register", { method: "POST", ...json({ client_name: "Claude", redirect_uris: [CALLBACK] }) })).json();
  const cookie = await login(app);
  const query = {
    response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: PKCE_CHALLENGE,
    code_challenge_method: "S256", state: "xyz", resource: "https://localhost/mcp",
  };
  const allowed = await app.request("/api/oauth/authorize", { method: "POST", ...json({ ...query, decision: "allow", ...(o.allowWrite ? { allowWrite: true } : {}) }, cookie) });
  const code = new URL((await allowed.json()).redirect).searchParams.get("code")!;
  const tokens = await (await app.request("/api/oauth/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: CALLBACK, code_verifier: PKCE_VERIFIER, client_id: client.client_id, resource: "https://localhost/mcp" }).toString(),
  })).json();
  return { client, cookie, tokens };
}
