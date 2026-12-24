import { describe, it, expect, afterEach } from "vitest";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer, request } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { safeInterval, startServer, type RunningServer } from "../src/boot";
import type { Config } from "../src/config";
import Database from "better-sqlite3";
import { openDb } from "../src/db/open";
import { createServices } from "../src/services";
import { PASSWORD } from "./helpers";
import { openAccountsDb } from "../src/db/accounts-schema";
import { createSqliteAccountRepository } from "../src/infrastructure/sqlite/account-repository";
import { dirname } from "node:path";

const cfg = (): Config => {
  const dir = mkdtempSync(join(tmpdir(), "think-boot-"));
  return {
    port: 0, dbPath: join(dir, "think.db"), filesDir: join(dir, "files"), ownerPassword: PASSWORD, ownerEmail: null, quotaBytes: null,
    sessionSecret: "z".repeat(32), cookieSecure: false, trustProxy: false, webDist: null, apiToken: null, importAllowPrivate: false, anthropicBaseUrl: null, groqBaseUrl: null, openaiBaseUrl: null, cloudflareBaseUrl: null, backup: null, litestreamConfig: null, primaryHosts: [], google: null, googleBaseUrl: null, litestreamAccountConfig: null,
  };
};

let running: RunningServer | null = null;
const logs: string[] = [];
const log = (m: string) => { logs.push(m); };
afterEach(async () => { await running?.shutdown().catch(() => {}); running = null; logs.length = 0; });

const url = (path: string) => `http://127.0.0.1:${running!.port}${path}`;
async function login(): Promise<string> {
  const res = await fetch(url("/api/auth/login"), {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }),
  });
  return res.headers.get("set-cookie")!.split(";")[0]!;
}
const createSpace = (cookie: string) => fetch(url("/api/spaces"), {
  method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name: "書" }),
});
/** a database that already has a space */
function seed(config: Config) {
  const db = openDb(config.dbPath);
  createServices(db, { now: () => 1, newId: () => "seeded" }).spaces.create("舊書");
  db.close();
}
async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) { if (await check()) return; await sleep(10); }
  throw new Error(`timed out waiting for ${what}`);
}

describe("startServer", () => {
  it("takes writes as soon as it listens, on a fresh server too", async () => {
    running = await startServer({ config: cfg(), log });
    expect((await fetch(url("/api/health"))).status).toBe(200);
    const cookie = await login();
    expect((await createSpace(cookie)).status).toBe(201);
  });

  it("counts wrong passwords by the real connection, and says once in the log that a proxy seems to be in front", async () => {
    running = await startServer({ config: cfg(), log });
    const guess = async (forwarded?: string) => (await fetch(url("/api/auth/login"), {
      method: "POST", headers: { "content-type": "application/json", ...(forwarded ? { "x-forwarded-for": forwarded } : {}) },
      body: JSON.stringify({ password: "nope" }),
    })).status;
    const warnings = () => logs.filter((m) => m.includes("TRUST_PROXY"));
    expect(await guess()).toBe(401);
    expect(warnings()).toEqual([]);
    for (let i = 0; i < 4; i++) expect(await guess(`10.0.0.${i}`)).toBe(401);
    expect(await guess("10.0.0.99")).toBe(429);
    expect(warnings()).toHaveLength(1);
  });

  it("goes by X-Forwarded-For with TRUST_PROXY, and has nothing to say about it", async () => {
    running = await startServer({ config: { ...cfg(), trustProxy: true }, log });
    const guess = async (forwarded: string) => (await fetch(url("/api/auth/login"), {
      method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": forwarded }, body: JSON.stringify({ password: "nope" }),
    })).status;
    for (let i = 0; i < 5; i++) expect(await guess("9.9.9.9")).toBe(401);
    expect(await guess("9.9.9.9")).toBe(429);
    expect(await guess("8.8.8.8")).toBe(401);
    expect(logs.filter((m) => m.includes("TRUST_PROXY"))).toEqual([]);
  });

  it("opens a database that already has data and keeps it", async () => {
    const config = cfg();
    seed(config);
    running = await startServer({ config, log });
    const cookie = await login();
    const spaces = await (await fetch(url("/api/spaces"), { headers: { cookie } })).json();
    expect(spaces.map((x: { name: string }) => x.name)).toEqual(["舊書"]);
    expect((await createSpace(cookie)).status).toBe(201);
  });

  it("fetches every subscription in the background", async () => {
    let items = 1;
    const site = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/rss+xml" });
      res.end(`<rss><channel><title>站</title>${Array.from({ length: items }, (_, i) =>
        `<item><title>${i}</title><link>https://site.example/${i}</link></item>`).join("")}</channel></rss>`);
    });
    site.listen(0, "127.0.0.1");
    await once(site, "listening");
    try {
      running = await startServer({ config: { ...cfg(), importAllowPrivate: true }, log, feedRefreshMs: 50 });
      const cookie = await login();
      const feed = `http://127.0.0.1:${(site.address() as AddressInfo).port}/rss`;
      const made = await fetch(url("/api/feeds"), { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ url: feed }) });
      expect(made.status).toBe(201);
      items = 3;
      await until(async () => (await (await fetch(url("/api/inbox"), { headers: { cookie } })).json()).length === 3, "the background fetch");
    } finally {
      site.close();
    }
  });

  it("stops accepting connections on shutdown", async () => {
    running = await startServer({ config: cfg(), log });
    const port = running.port;
    await running.shutdown();
    running = null;
    await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
  });
});

describe("startServer with accounts (多帳號)", () => {
  /** a request sent to this host (fetch cannot set Host) */
  const at = (host: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<{ status: number; json: () => Promise<any> }>((done, fail) => {
      const req = request({ host: "127.0.0.1", port: running!.port, path, method: init.method ?? "GET", headers: { ...init.headers, host } }, (res) => {
        let body = "";
        res.on("data", (d) => { body += d; });
        res.on("end", () => done({ status: res.statusCode!, json: async () => JSON.parse(body) }));
      });
      req.on("error", fail);
      req.end(init.body);
    });
  /** a second account, Bob, whose database already has a space */
  function withBob(config: Config) {
    const bobDb = join(dirname(config.dbPath), "accounts", "bob", "think.db");
    mkdirSync(dirname(bobDb), { recursive: true });
    const db = openDb(bobDb);
    const space = createServices(db, { now: () => 1, newId: () => "bob-space" }).spaces.create("Bob 的白板");
    db.close();
    const accounts = openAccountsDb(join(dirname(config.dbPath), "accounts.db"));
    const repo = createSqliteAccountRepository(accounts);
    repo.save({ id: "bob", name: "Bob", isAdmin: false, status: "active", dbPath: bobDb, filesDir: join(dirname(bobDb), "files"), createdAt: 5 });
    repo.setHosts("bob", ["bob.localhost"]);
    accounts.close();
    return space.id;
  }

  it("answers a host no account has with the same 404 as anything that does not exist, but /api/health on any", async () => {
    running = await startServer({ config: { ...cfg(), primaryHosts: ["localhost", "127.0.0.1"] }, log });
    for (const path of ["/api/auth/me", "/api/spaces", "/s/whatever", "/mcp"]) {
      const res = await at("nobody.localhost", path);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
    expect((await at("nobody.localhost", "/api/health")).status).toBe(200);
    expect((await at("localhost", "/api/auth/me")).status).toBe(200);
    expect((await fetch(url("/api/auth/me"))).status).toBe(200);
    // the account is chosen by Host: X-Forwarded-Host, which a client can send through the tunnel, does not choose it
    expect((await at("localhost", "/api/auth/me", { headers: { "x-forwarded-host": "nobody.localhost" } })).status).toBe(200);
    expect((await at("nobody.localhost", "/api/auth/me", { headers: { "x-forwarded-host": "localhost" } })).status).toBe(404);
    expect((await at("nobody.localhost", "/api/spaces")).status).toBe(404);
  });

  it("deletes the AI keys a disabled account's database still keeps, without opening the account", async () => {
    const config = { ...cfg(), primaryHosts: ["127.0.0.1"] };
    withBob(config);
    const bobDb = join(dirname(config.dbPath), "accounts", "bob", "think.db");
    const db = openDb(bobDb);
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('ai.apiKey', 'sk-ant-stored-0001'), ('groq.apiKey', 'gsk_stored_0004')").run();
    db.close();
    const accounts = openAccountsDb(join(dirname(config.dbPath), "accounts.db"));
    accounts.prepare("UPDATE accounts SET status = 'disabled' WHERE id = 'bob'").run();
    accounts.close();
    running = await startServer({ config, log });
    // read as the file is (openDb would delete them itself)
    const raw = new Database(bobDb, { readonly: true });
    expect(raw.prepare("SELECT key FROM meta WHERE key LIKE '%apiKey'").pluck().all()).toEqual([]);
    raw.close();
    expect((logs.join("\n"))).not.toContain("sk-ant-stored");
  });

  it("keeps serving the others when an account's database cannot be opened, and stays healthy", async () => {
    // the primary account has a feed, so its background refresh shows (it is fetched)
    let fetched = 0;
    const feed = createServer((_req, res) => { fetched++; res.writeHead(500); res.end(); });
    feed.listen(0, "127.0.0.1");
    await once(feed, "listening");
    const config = { ...cfg(), primaryHosts: ["127.0.0.1"], importAllowPrivate: true };
    const primary = openDb(config.dbPath);
    primary.prepare("INSERT INTO feeds (id, url, title, created_at, updated_at) VALUES ('f', ?, 'Feed', 1, 1)")
      .run(`http://127.0.0.1:${(feed.address() as AddressInfo).port}/feed.xml`);
    primary.close();
    const accounts = openAccountsDb(join(dirname(config.dbPath), "accounts.db"));
    const repo = createSqliteAccountRepository(accounts);
    // its database path is a folder: it cannot be opened (carol is older than the primary account: she comes first)
    const broken = join(dirname(config.dbPath), "accounts", "carol", "think.db");
    mkdirSync(broken, { recursive: true });
    repo.save({ id: "carol", name: "Carol", isAdmin: false, status: "active", dbPath: broken, filesDir: join(broken, "files"), createdAt: -1 });
    repo.setHosts("carol", ["carol.localhost"]);
    accounts.close();
    try {
      running = await startServer({ config, log, feedRefreshMs: 20 });
      await until(() => logs.some((m) => m.includes("account carol could not be opened")), "carol's failure to open");
      expect((await fetch(url("/api/health"))).status).toBe(200);
      expect((await fetch(url("/api/auth/me"))).status).toBe(200);
      const carol = await at("carol.localhost", "/api/auth/me");
      expect(carol.status).toBe(500);
      expect(await carol.json()).toEqual({ error: "internal" });
      // the background tasks still run for the primary account after carol's fails
      await until(() => logs.some((m) => m.includes("scheduled task failed for account carol")), "carol's failure in the background");
      await until(() => fetched >= 2, "the primary account's feed fetched in the background");
      // and carol is not tried again on every request: a minute at the soonest
      // an open that failed logs "account carol could not be opened: …"; a background task that meets the remembered
      // failure logs "scheduled task failed for account carol: account carol could not be opened a moment ago", which
      // every 20 ms tick adds, so only the first kind counts as a try
      const opens = () => logs.filter((m) => m.startsWith("account carol could not be opened:")).length;
      const tries = opens();
      for (let i = 0; i < 3; i++) expect((await at("carol.localhost", "/api/auth/me")).status).toBe(500);
      expect(opens()).toBe(tries);
    } finally {
      feed.close();
    }
  });

  it("never makes again empty an account's database that was made before and is gone, with no backup to restore", async () => {
    const config = { ...cfg(), primaryHosts: ["127.0.0.1"] };
    const accounts = openAccountsDb(join(dirname(config.dbPath), "accounts.db"));
    const repo = createSqliteAccountRepository(accounts);
    const dbPath = join(dirname(config.dbPath), "accounts", "dave", "think.db");
    repo.save({ id: "dave", name: "Dave", isAdmin: false, status: "active", dbPath, filesDir: join(dirname(dbPath), "files"), createdAt: 5 });
    repo.setHosts("dave", ["dave.localhost"]);
    accounts.close();
    // a new account's database is made on its first request
    running = await startServer({ config, log });
    expect((await at("dave.localhost", "/api/auth/me")).status).toBe(200);
    await running.shutdown();
    // the volume lost it: Dave's host answers 500 rather than an empty account
    const { rmSync } = await import("node:fs");
    rmSync(dirname(dbPath), { recursive: true });
    running = await startServer({ config, log });
    await until(() => logs.some((m) => m.includes("account dave could not be opened") && m.includes("no backup")), "dave refused");
    expect((await at("dave.localhost", "/api/auth/me")).status).toBe(500);
    const { existsSync } = await import("node:fs");
    expect(existsSync(dbPath)).toBe(false);
  });

  it("without PRIMARY_HOSTS, the primary account answers every host, as before accounts", async () => {
    running = await startServer({ config: cfg(), log });
    expect((await at("anything.example", "/api/auth/me")).status).toBe(200);
  });

  it("serves each account from its own database, and a login or the API token is good for its own account only", async () => {
    const config = { ...cfg(), primaryHosts: ["127.0.0.1"], apiToken: "t".repeat(32) };
    const bobSpace = withBob(config);
    running = await startServer({ config, log });
    const cookie = await login();
    expect((await createSpace(cookie)).status).toBe(201);

    // Bob's host is Bob's site: it answers, as it does any visitor, with a 401; a host nobody has is a 404
    expect((await at("bob.localhost", `/api/spaces/${bobSpace}/elements`)).status).toBe(401);
    expect((await at("nobody.localhost", `/api/spaces/${bobSpace}/elements`)).status).toBe(404);
    // Paul's login and THINK_API_TOKEN are Paul's: on Bob's host they are a visitor's
    expect(await (await at("bob.localhost", "/api/auth/me", { headers: { cookie } })).json()).toEqual({ owner: false });
    expect((await at("bob.localhost", "/api/spaces", { headers: { cookie } })).status).toBe(401);
    expect((await at("bob.localhost", "/api/spaces", { headers: { authorization: `Bearer ${"t".repeat(32)}` } })).status).toBe(401);
    expect((await fetch(url("/api/spaces"), { headers: { authorization: `Bearer ${"t".repeat(32)}` } })).status).toBe(200);
    const mcp = (host: string) => at(host, "/mcp", {
      method: "POST", headers: { authorization: `Bearer ${"t".repeat(32)}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect((await mcp("bob.localhost")).status).toBe(401);
    expect((await mcp("127.0.0.1")).status).toBe(200);
    // the password is Paul's alone
    const bobLogin = await at("bob.localhost", "/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }),
    });
    expect(bobLogin.status).toBe(401);
    // Bob's database has his space and not Paul's
    const db = openDb(join(dirname(config.dbPath), "accounts", "bob", "think.db"));
    expect(createServices(db, { now: () => 1, newId: () => "y" }).spaces.list("owner").map((x) => x.name)).toEqual(["Bob 的白板"]);
    db.close();
  });
});

describe("safeInterval", () => {
  it("logs a failing run instead of crashing", async () => {
    const errors: string[] = [];
    let calls = 0;
    const stop = safeInterval(async () => { calls++; throw new Error("SQLITE_BUSY"); }, 5, (m) => errors.push(m));
    await sleep(40);
    await stop();
    expect(calls).toBeGreaterThan(1);
    expect(errors[0]).toContain("SQLITE_BUSY");
  });
});

describe("startServer with R2", () => {
  it("uploads images and the daily snapshot to R2, brings a lost image back from it, and shuts down without waiting", async () => {
    const objects = new Map<string, Buffer>();
    const r2 = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const key = decodeURIComponent(req.url!.replace(/^\/think\//, ""));
        if (req.method === "PUT") { objects.set(key, Buffer.concat(chunks)); res.writeHead(200).end(); return; }
        const body = objects.get(key);
        if (body) res.writeHead(200).end(body); else res.writeHead(404).end();
      });
    }).listen(0, "127.0.0.1");
    await once(r2, "listening");
    try {
      const config = { ...cfg(), backup: { accountId: "acc", accessKeyId: "key", secretAccessKey: "secret", bucket: "think" } };
      running = await startServer({
        config, log, backupFilesMs: 20, backupDailyMs: 50, r2Endpoint: `http://127.0.0.1:${(r2.address() as AddressInfo).port}`,
      });
      const cookie = await login();
      const sharp = (await import("sharp")).default;
      const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#4488cc" } }).jpeg().toBuffer();
      const upload = await fetch(url("/api/files"), { method: "POST", headers: { "content-type": "image/jpeg", cookie }, body: jpeg });
      expect(upload.status).toBe(201);
      const { id } = (await upload.json()) as { id: string };
      await until(() => objects.has(`files/${id}.display.webp`) && objects.has(`files/${id}.thumb.webp`), "the image in R2");
      await until(() => [...objects.keys()].some((k) => /^snapshots\/think-\d{4}-\d{2}-\d{2}\.db$/.test(k)), "the snapshot in R2");

      const { rmSync } = await import("node:fs");
      rmSync(join(config.filesDir, `${id}.display.webp`));
      const res = await fetch(url(`/api/files/${id}/display`), { headers: { cookie } });
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(objects.get(`files/${id}.display.webp`));

      // the check is waiting for Litestream (75 seconds): shutting down does not wait for it
      const started = Date.now();
      await running.shutdown();
      running = null;
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      r2.close();
    }
  });
});
