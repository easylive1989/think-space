import { briefRoutes } from "./brief-routes";
import { Hono } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import type { Config } from "../config";
import type { Services } from "../services";
import { verifySessionToken, type SessionEpochs } from "../auth/session";
import crypto from "node:crypto";
import { authRoutes, clientKey, SESSION_COOKIE, sessionCookie, startSession } from "./auth-routes";
import { sameOriginWrites } from "./same-origin";
import { createLoginLimiter } from "../auth/rate-limit";
import { spaceRoutes } from "./space-routes";
import { agentRoutes } from "./agent-routes";
import { aiThreadRoutes, askRoutes } from "./ask-routes";
import { groupRoutes } from "./group-routes";
import { articleRoutes, articleHistoryRoutes, folderRoutes } from "./reading-routes";
import { bookmarkRoutes } from "./bookmark-routes";
import { libraryRoutes } from "./library-routes";
import { bookRoutes } from "./book-routes";
import { bookCategoryRoutes } from "./book-category-routes";
import { feedGroupRoutes, feedRoutes, inboxRoutes } from "./feed-routes";
import { ebookRoutes } from "./ebook-routes";
import { highlightRoutes, spaceHighlightRoutes, articleHighlightRoutes } from "./highlight-routes";
import { elementRoutes } from "./element-routes";
import { relationRoutes } from "./relation-routes";
import type { RelationsReader } from "../infrastructure/sqlite/relations";
import { searchRoutes } from "./search-routes";
import { cardRoutes } from "./card-routes";
import { backupRoutes } from "./backup-routes";
import { trashRoutes } from "./trash-routes";
import { mediaRoutes } from "./media-routes";
import { dailyReviewRoutes } from "./daily-review-routes";
import { reviewChatRoutes } from "./review-chat-routes";
import { exportRoutes } from "./export-routes";
import { settingsRoutes } from "./settings-routes";
import type { CardWall } from "../infrastructure/sqlite/card-wall";
import type { Searcher } from "../search/search";
import { fileRoutes } from "./file-routes";
import { videoRoutes } from "./video-routes";
import { htmlPageRoutes } from "./html-page-routes";
import { pdfRoutes } from "./pdf-routes";
import { staticRoutes } from "./static-routes";
import { oauthRoutes, wellKnownRoutes } from "./oauth-routes";
import { mcpRoutes } from "./mcp-routes";
import { ACCESS_PREFIX } from "../domain/oauth";
import type { FileStore } from "../files/file-store";
import { PRIMARY_ACCOUNT_ID } from "../domain/account";
import type { LoginService } from "../application/login-service";
import { googleRoutes } from "./google-routes";
import { apiTokenRoutes } from "./api-token-routes";
import { proposalRoutes } from "./proposal-routes";

export interface AppDeps {
  /** the application services: the use cases the routes call */
  services: Services;
  relations: RelationsReader;
  search: Searcher;
  /** the owner's card wall */
  cards: CardWall;
  files: FileStore;
  /** re-downloads a file missing from disk (from R2); absent when R2 is not configured */
  recoverFile?: (fileId: string) => Promise<boolean>;
  /** the same, for a book's file */
  recoverBookFile?: (bookId: string) => Promise<boolean>;
  /** the same, for an article's video */
  recoverVideoFile?: (videoId: string) => Promise<boolean>;
  /** the same, for a 互動頁 */
  recoverPageFile?: (pageId: string) => Promise<boolean>;
  /** a PDF article's file missing from disk, brought back from R2 (when R2 is set up) */
  recoverPdfFile?: (pdfId: string) => Promise<boolean>;
  config: Config;
  now: () => number;
  /** which logins are still good (登出所有裝置 moves to the next epoch) */
  sessions: SessionEpochs;
  /** true when the database answers; backs GET /api/health */
  checkHealth?: () => boolean;
  /**
   * whose app this is (多帳號: an app per account, chosen by host); the primary account (Paul's) unless given. Only the
   * primary account takes the password, THINK_API_TOKEN and logins from before accounts
   */
  account?: AppAccount;
  /** Google 登入, shared by every account's app (多帳號 Task 2); absent: password only */
  login?: LoginService;
  /** the account's disk quota (null: none) and what it takes; absent: no quota */
  quota?: { limit(): number | null; used(): number };
}

/** primary: the instance's owner's account, the one OWNER_PASSWORD, OWNER_EMAIL and QUOTA_BYTES are about */
export interface AppAccount { id: string; primary: boolean }
export const PRIMARY_APP_ACCOUNT: AppAccount = { id: PRIMARY_ACCOUNT_ID, primary: true };

/**
 * owner: the request is the account owner's (a session cookie, an API token or THINK_API_TOKEN); session: by the session
 * cookie, a browser the owner signed in on (what changes how the account is signed in to takes this, requireSession)
 */
export type AppEnv = { Variables: { owner: boolean; session: boolean } };

/** constant-time comparison, so response timing says nothing about how much of a guess was right */
export function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // every answer is to be taken as the type it says: a browser never guesses an API's JSON (or anything else) to be a
  // page or a script
  app.use("*", async (c, next) => {
    await next();
    try {
      c.res.headers.set("X-Content-Type-Options", "nosniff");
    } catch {
      // a response whose headers are fixed (one passed on as fetched): copied
      c.res = new Response(c.res.body, c.res);
      c.res.headers.set("X-Content-Type-Options", "nosniff");
    }
  });
  app.use("/api/*", sameOriginWrites);

  // wrong API tokens are limited like wrong passwords, by client address
  const tokenLimiter = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now: deps.now });
  const account = deps.account ?? PRIMARY_APP_ACCOUNT;
  // THINK_API_TOKEN is the primary account's
  const apiToken = account.primary ? deps.config.apiToken : null;
  app.use("*", async (c, next) => {
    const secure = deps.config.cookieSecure;
    const own = getCookie(c, sessionCookie(secure));
    // a browser signed in before the __Host- cookie still has ts_session: taken only while it has no __Host- one (so
    // a ts_session another host set cannot shadow it), and moved over to __Host- below
    const before = secure && own === undefined ? getCookie(c, SESSION_COOKIE) : undefined;
    const session = verifySessionToken(own ?? before, deps.config.sessionSecret, deps.now(), deps.sessions.current(),
      account.id, { legacy: account.primary });
    if (session && before !== undefined) {
      startSession(c, { config: deps.config, now: deps.now, sessions: deps.sessions, account });
      deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    }
    let owner = session;
    const auth = c.req.header("authorization");
    // the Claude connector's access tokens are good on /mcp alone (it checks them itself), and are no wrong guess here
    if (!owner && auth?.startsWith("Bearer ") && !auth.startsWith(`Bearer ${ACCESS_PREFIX}`)) {
      const key = clientKey(c, deps.config);
      if (tokenLimiter.isBlocked(key)) return c.json({ error: "too_many_attempts" }, 429);
      const token = auth.slice("Bearer ".length);
      // the account's own tokens (帳號頁), then THINK_API_TOKEN (the primary account's)
      const own = deps.services.apiTokens.authenticate(token);
      if (own || (apiToken !== null && sameToken(token, apiToken))) {
        tokenLimiter.reset(key);
        // a read-only token (the blog's build) reads: any other request is refused before it reaches a route; /mcp
        // (POST alone) refuses its write tools itself
        const reads = c.req.method === "GET" || c.req.method === "HEAD" || c.req.path === "/mcp" || c.req.path === "/mcp/";
        if (own?.readOnly && !reads) return c.json({ error: "read_only_token" }, 403);
        owner = true;
      } else {
        tokenLimiter.recordFailure(key);
      }
    }
    c.set("owner", owner);
    c.set("session", session);
    await next();
  });

  app.get("/api/health", (c) => {
    c.header("Cache-Control", "no-store");
    let ok = false;
    try { ok = deps.checkHealth?.() ?? true; } catch { /* reported as unhealthy */ }
    return c.json({ ok }, ok ? 200 : 503);
  });
  app.route("/api/auth", authRoutes(deps));
  app.route("/api/auth", googleRoutes(deps));
  app.route("/api/tokens", apiTokenRoutes(deps));
  app.route("/api/proposals", proposalRoutes(deps));
  // 帳號頁's 空間 (多帳號 Task 6): what the account takes on disk and its quota (null: none, QUOTA_BYTES not set); owner only
  app.get("/api/account/disk", (c) => {
    if (!c.get("owner")) return c.json({ error: "unauthorized" }, 401);
    c.header("Cache-Control", "no-store");
    const quotaBytes = deps.quota?.limit() ?? null;
    return c.json({ usedBytes: quotaBytes === null ? null : deps.quota!.used(), quotaBytes });
  });
  // the Claude connector (docs/superpowers/specs/2026-11-13-claude-connector-design.md)
  app.route("/.well-known", wellKnownRoutes(deps));
  app.route("/api/oauth", oauthRoutes(deps));
  app.route("/mcp", mcpRoutes(deps));
  app.route("/api/elements", relationRoutes(deps));
  app.route("/api/search", searchRoutes(deps));
  app.route("/api/cards", cardRoutes(deps));
  app.route("/api/settings", settingsRoutes(deps));
  app.route("/api/backup", backupRoutes(deps));
  app.route("/api/trash", trashRoutes(deps));
  app.route("/api/media", mediaRoutes(deps));
  const dailyReview = dailyReviewRoutes(deps);
  app.route("/api/views", dailyReview.views);
  app.route("/api/daily-review", dailyReview.review);
  app.route("/api/settings/review", dailyReview.settings);
  app.route("/api/review", reviewChatRoutes(deps));
  app.route("/api/export", exportRoutes(deps));
  app.route("/api/files", fileRoutes(deps));
  app.route("/api/videos", videoRoutes(deps));
  app.route("/api/pages", htmlPageRoutes(deps));
  app.route("/api/pdfs", pdfRoutes(deps));
  app.route("/api/spaces", spaceRoutes(deps));
  app.route("/api/groups", groupRoutes(deps));
  app.route("/api/folders", folderRoutes(deps));
  app.route("/api/articles", articleRoutes(deps));
  app.route("/api/article-history", articleHistoryRoutes(deps));
  app.route("/api/articles", briefRoutes(deps));
  app.route("/api/articles", agentRoutes(deps, "article", (d, id) => d.services.reading.readArticle(id) !== undefined));
  app.route("/api/spaces", agentRoutes(deps, "space", (d, id) => d.services.canvas.open("owner", id) !== undefined));
  app.route("/api/ask", askRoutes(deps));
  app.route("/api/ai", aiThreadRoutes(deps));
  app.route("/api/bookmarks", bookmarkRoutes(deps));
  app.route("/api/feeds", feedRoutes(deps));
  app.route("/api/feed-groups", feedGroupRoutes(deps));
  app.route("/api/inbox", inboxRoutes(deps));
  app.route("/api/library", libraryRoutes(deps));
  app.route("/api/listed-books", bookRoutes(deps));
  app.route("/api/book-categories", bookCategoryRoutes(deps));
  app.route("/api/books", ebookRoutes(deps));
  app.route("/api/highlights", highlightRoutes(deps));
  app.route("/api/spaces", elementRoutes(deps));
  app.route("/api/spaces", spaceHighlightRoutes(deps));
  app.route("/api/articles", articleHighlightRoutes(deps));
  if (deps.config.webDist) app.route("/", staticRoutes(deps.config.webDist));

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
