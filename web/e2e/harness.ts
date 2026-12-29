import { spawn, execSync, type ChildProcess } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes, randomInt } from "node:crypto";
import { chromium, type Browser, type Page } from "playwright-core";
import { startFakeClaude } from "./fake-claude";
import { startFakeOpenAi } from "./fake-openai";
import { startFakeCloudflare, type FakeCloudflareRun } from "./fake-cloudflare";
import { startFakeGroq, type FakeGroqRequest } from "./fake-groq";
import { FAKE_GOOGLE_CLIENT_ID, FAKE_GOOGLE_CLIENT_SECRET, startFakeGoogle } from "./fake-google";

export interface Harness {
  baseUrl: string;
  apiUrl: string;
  password: string;
  browser: Browser;
  /** the stand-in for the Claude API the server translates with: what it was asked */
  /** keys: the key each message came with */
  claude: { requests: any[]; keys: string[] };
  /** a stand-in for OpenAI: what the server asked it */
  /** requests: the Responses API's bodies; speech: what its speech to text (whisper-1) was sent */
  openai: { requests: any[]; speech: FakeGroqRequest[]; /** the Images API's bodies */ images: any[] };
  /** the stand-in for Cloudflare Workers AI (生圖): each model run it was sent */
  cloudflare: { runs: FakeCloudflareRun[] };
  /** the stand-in for Groq the server transcribes podcasts with: what it was sent */
  groq: { requests: FakeGroqRequest[] };
  /** where the server keeps its databases (accounts.db among them) */
  dataDir: string;
  /** where the server keeps its files (images, books, 互動頁…): this run's own, gone with it */
  filesDir: string;
  /** the stand-in for Google 登入 (absent when the harness has none): set `as` to who signs in next */
  google: Awaited<ReturnType<typeof startFakeGoogle>> | null;
  /** `motion`: with the site's transitions; otherwise the browser asks for less motion, and a page gone to is there at once.
   * `scrollBars`: in a browser that draws scroll bars (headless Chrome hides them all, ::-webkit-scrollbar ones too) */
  newPage(opts?: { loggedIn?: boolean; device?: "desktop" | "phone"; locale?: string; scrollBars?: boolean; motion?: boolean }): Promise<Page>;
  /** as the owner, straight to the server (with the owner's session cookie) */
  api(path: string, init?: RequestInit): Promise<Response>;
  /** the server's THINK_API_TOKEN (what the CLI and scripts sign in with) */
  apiToken: string;
  /** runs the think CLI against this server with the test API token; json is stdout parsed, when it is JSON */
  /** runs the CLI; it writes at once (THINK_YES) unless `proposes`: then as a person runs it, proposing what it changes */
  think(args: string[], opts?: { stdin?: string; proposes?: boolean }): Promise<{ code: number; stdout: string; stderr: string; json: any }>;
  /** the server is killed (as a power cut does it: no goodbye) and started again on the same database, files and port */
  restartServer(): Promise<void>;
  /** what a failure leaves to look at, saved in `to`: a picture and the address of each page still open, the server's and the preview's output */
  saveEvidence(to: string): Promise<void>;
  close(): Promise<void>;
}

const WEB = resolve(import.meta.dirname, "..");
const SERVER = resolve(WEB, "../server");
const CLI = resolve(WEB, "../cli");
/**
 * The browser the scenarios drive: CHROME_PATH if set, else a local Chrome (macOS or Linux), else the Chromium
 * that `npx playwright-core install chromium` downloads (handy in a cloud session without Chrome).
 */
export function findChrome(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ];
  try { candidates.push(chromium.executablePath()); } catch { /* no downloaded Chromium */ }
  const found = candidates.find((p): p is string => !!p && existsSync(p));
  if (!found) throw new Error("找不到 Chrome：設定 CHROME_PATH，或先執行 npx playwright-core install chromium");
  return found;
}

/**
 * Chrome's arguments that keep it on this machine: any other name is not found (a request a scenario answers with
 * page.route never asks), and a proxy of the machine's is not used, which would look the names up itself.
 * `own`: names a scenario serves here (x.com → 127.0.0.1).
 */
export const chromiumArgs = (own: Record<string, string> = {}): string[] => [
  "--no-proxy-server",
  `--host-resolver-rules=${[
    ...Object.entries(own).map(([name, at]) => `MAP ${name} ${at}`), "MAP * ~NOTFOUND",
    "EXCLUDE localhost", "EXCLUDE *.localhost", "EXCLUDE 127.0.0.1",
  ].join(", ")}`,
];

/**
 * A free port for the server or the preview, which take it a second later: from a range of this scenario's own (E2E_SLOT,
 * run.ts), below those the system hands out, so nothing started meanwhile gets it.
 */
async function freePort(): Promise<number> {
  const from = 12_000 + Number(process.env.E2E_SLOT ?? 0) * 1000;
  for (let tries = 0; tries < 50; tries++) {
    const port = from + randomInt(1000);
    const free = await new Promise<boolean>((ok) => {
      const s = createServer();
      s.once("error", () => ok(false));
      s.listen(port, () => s.close(() => ok(true)));
    });
    if (free) return port;
  }
  throw new Error(`no free port from ${from} to ${from + 999}`);
}

/** `log`: the output of what should answer there, told when it does not */
async function waitFor(url: string, log: string, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out waiting for ${url}; its output:\n${readFileSync(log, "utf8").slice(-4000)}`);
}

export function buildWeb() {
  // its errors are shown: a second build at the same time is refused (use E2E_NO_BUILD=1)
  execSync("npx vite build", { cwd: WEB, stdio: ["ignore", "ignore", "inherit"] });
}

/** what kind of site startHarness starts (a scenario may ask run.ts for one with `export const harness`) */
export interface HarnessOptions {
  google?: boolean;
  /** false: the site has no OWNER_PASSWORD (its owner is OWNER_EMAIL, in `env`): `api` and `newPage({ loggedIn })` sign nobody in */
  password?: boolean;
  /** more of the server's environment (OWNER_EMAIL, QUOTA_BYTES) */
  env?: Record<string, string>;
}

/** a fresh server, database and preview; call buildWeb() first */
export async function startHarness(opts: HarnessOptions = {}): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "think-e2e-"));
  const filesDir = join(dir, "files");
  const password = "e2e-password-123";
  const apiToken = randomBytes(32).toString("hex");
  const children: ChildProcess[] = [];
  // what each writes goes to a file of its own in this run's folder (kept only when the scenario fails: saveEvidence)
  const serverLog = join(dir, "server.log");
  const previewLog = join(dir, "preview.log");
  const start = (cmd: string, args: string[], cwd: string, env: Record<string, string>, log: string) => {
    const out = openSync(log, "a");
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", out, out] });
    closeSync(out);
    children.push(child);
    return child;
  };

  // translations go to a fake Claude API on this machine, never to Anthropic (FAKE_CLAUDE_KEY is the key it takes)
  const claude = await startFakeClaude({ delayMs: 400 });
  const openai = await startFakeOpenAi();
  // 生圖 with Cloudflare goes to a fake Workers AI (FAKE_CLOUDFLARE_KEY), never to Cloudflare
  const cloudflare = await startFakeCloudflare();
  // podcast transcripts likewise go to a fake Groq (FAKE_GROQ_KEY), never to Groq
  const groq = await startFakeGroq({ delayMs: 300 });
  // Google 登入 goes to a fake Google, never to Google
  const google = opts.google === false ? null : await startFakeGoogle();
  const apiPort = await freePort();
  const startServer = () => start("npx", ["tsx", "--import", pathToFileURL(resolve(import.meta.dirname, "offline.mjs")).href, "src/main.ts"], SERVER, {
    ...(opts.password === false ? { OWNER_PASSWORD: "" } : { OWNER_PASSWORD: password }), SESSION_SECRET: sessionSecret, COOKIE_SECURE: "false",
    // the scenarios say which address they guess from in X-Forwarded-For, as a reverse proxy would
    TRUST_PROXY: "true",
    DB_PATH: join(dir, "e2e.db"), FILES_DIR: filesDir, PORT: String(apiPort),
    THINK_API_TOKEN: apiToken,
    // 存網址 reads pages the scenarios serve on this machine
    IMPORT_ALLOW_PRIVATE: "true",
    ANTHROPIC_BASE_URL: claude.url, ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "",
    GROQ_BASE_URL: groq.url, OPENAI_BASE_URL: openai.url, CLOUDFLARE_BASE_URL: cloudflare.url,
    // 多帳號: the primary account answers here only, so any other host is no account at all (the privacy scenario's nobody.localhost)
    PRIMARY_HOSTS: "localhost,127.0.0.1",
    ...(google ? { GOOGLE_CLIENT_ID: FAKE_GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: FAKE_GOOGLE_CLIENT_SECRET, GOOGLE_BASE_URL: google.url } : {}),
    ...opts.env,
  }, serverLog);
  // the same all along, so who was signed in still is after restartServer
  const sessionSecret = randomBytes(32).toString("hex");
  let server = startServer();
  const apiUrl = `http://localhost:${apiPort}`;
  await waitFor(`${apiUrl}/api/auth/me`, serverLog);

  const webPort = await freePort();
  // --bypass-lock: Vite refuses a second preview of the same project, and several runs may go at once
  start("npx", ["vite", "preview", "--port", String(webPort), "--strictPort", "--bypass-lock"], WEB, { API_TARGET: apiUrl }, previewLog);
  const baseUrl = `http://localhost:${webPort}`;
  await waitFor(baseUrl, previewLog);

  const login = opts.password === false ? null : await fetch(`${apiUrl}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }),
  });
  const cookie = login?.headers.get("set-cookie")!.split(";")[0] ?? "";

  const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: chromiumArgs() });
  let barsBrowser: Browser | undefined;

  return {
    baseUrl, apiUrl, password, browser, claude, openai, cloudflare, groq, google, dataDir: dir, filesDir,
    async newPage({ loggedIn = false, device = "desktop", locale = "zh-TW", scrollBars = false, motion = false }: { loggedIn?: boolean; device?: "desktop" | "phone"; locale?: string; scrollBars?: boolean; motion?: boolean } = {}) {
      const from = scrollBars
        ? (barsBrowser ??= await chromium.launch({ executablePath: findChrome(), headless: true, args: chromiumArgs(), ignoreDefaultArgs: ["--hide-scrollbars"] }))
        : browser;
      // the browser's language picks the site's (i18n/locale.ts): traditional Chinese unless a scenario asks for another
      const reducedMotion = motion ? "no-preference" as const : "reduce" as const;
      const context = await from.newContext(device === "phone"
        ? { reducedMotion, viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale }
        : { reducedMotion, viewport: { width: 1440, height: 900 }, locale });
      if (loggedIn) await context.request.post(`${baseUrl}/api/auth/login`, { data: { password } });
      return context.newPage();
    },
    think: (args, opts = {}) => new Promise((done, fail) => {
      const child = spawn("npx", ["tsx", "src/bin.ts", ...args], {
        cwd: CLI, stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, THINK_URL: baseUrl, THINK_TOKEN: apiToken, THINK_CONFIG: join(dir, "think-config.json"), THINK_YES: opts.proposes ? "" : "1" },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => { stdout += d; });
      child.stderr.on("data", (d) => { stderr += d; });
      child.on("error", fail);
      child.on("close", (code) => {
        let json: any = null;
        try { json = JSON.parse(stdout); } catch { /* help text */ }
        done({ code: code ?? 1, stdout, stderr, json });
      });
      child.stdin.end(opts.stdin ?? "");
    }),
    apiToken,
    api: (path, init = {}) => fetch(`${apiUrl}${path}`, {
      ...init, headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
    }),
    async restartServer() {
      const ended = new Promise((resolve) => server.once("exit", resolve));
      process.kill(-server.pid!, "SIGKILL");
      await ended;
      server = startServer();
      await waitFor(`${apiUrl}/api/auth/me`, serverLog);
    },
    async saveEvidence(to) {
      mkdirSync(to, { recursive: true });
      copyFileSync(serverLog, join(to, "server.log"));
      copyFileSync(previewLog, join(to, "preview.log"));
      const pages = [browser, ...(barsBrowser ? [barsBrowser] : [])].flatMap((b) => b.contexts()).flatMap((c) => c.pages());
      const list: string[] = [];
      for (const [i, page] of pages.entries()) {
        // a page that cannot be drawn (a confirm is up, it hangs) says so, and the others still are
        const shot = await page.screenshot({ path: join(to, `page-${i + 1}.png`), timeout: 5000 })
          .then(() => `page-${i + 1}.png`, (err) => `no picture (${String(err).split("\n")[0]})`);
        list.push(`${shot}\t${page.url()}`);
      }
      writeFileSync(join(to, "pages.txt"), list.length ? `${list.join("\n")}\n` : "no page was open\n");
    },
    async close() {
      await browser.close().catch(() => {});
      await barsBrowser?.close().catch(() => {});
      await claude.close().catch(() => {});
      await openai.close().catch(() => {});
      await cloudflare.close().catch(() => {});
      await groq.close().catch(() => {});
      await google?.close().catch(() => {});
      for (const c of children) {
        try { process.kill(-c.pid!, "SIGTERM"); } catch { /* already gone */ }
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
