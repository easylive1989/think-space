import { describe, it, expect } from "vitest";
import { loadConfig, ConfigError } from "../src/config";

const ok = { OWNER_PASSWORD: "12345678", SESSION_SECRET: "s".repeat(32) };

describe("loadConfig", () => {
  it("applies defaults", () => {
    expect(loadConfig(ok)).toEqual({ port: 8787, dbPath: "./data/think.db", filesDir: "./data/files",
      ownerPassword: "12345678", ownerEmail: null, quotaBytes: null, sessionSecret: "s".repeat(32), cookieSecure: true, trustProxy: false, webDist: null, apiToken: null,
      importAllowPrivate: false, anthropicBaseUrl: null, groqBaseUrl: null, openaiBaseUrl: null, cloudflareBaseUrl: null, backup: null, litestreamConfig: null, primaryHosts: [], google: null, googleBaseUrl: null, litestreamAccountConfig: null });
  });
  it("backs up to R2 when R2_BUCKET is set, with all four settings", () => {
    const r2 = { R2_ACCOUNT_ID: "acc", R2_ACCESS_KEY_ID: "key", R2_SECRET_ACCESS_KEY: "secret", R2_BUCKET: "think" };
    expect(loadConfig({ ...ok, ...r2 }).backup).toEqual({ accountId: "acc", accessKeyId: "key", secretAccessKey: "secret", bucket: "think" });
    expect(() => loadConfig({ ...ok, ...r2, R2_SECRET_ACCESS_KEY: "" })).toThrowError(/R2_SECRET_ACCESS_KEY/);
    expect(() => loadConfig({ ...ok, R2_BUCKET: "think" })).toThrowError(/R2_ACCOUNT_ID/);
    // an empty R2_BUCKET turns it off, as the entrypoint does
    expect(loadConfig({ ...ok, ...r2, R2_BUCKET: "" }).backup).toBeNull();
    expect(loadConfig({ ...ok, LITESTREAM_CONFIG: "/etc/litestream/r2.yml" }).litestreamConfig).toBe("/etc/litestream/r2.yml");
  });
  it("believes X-Forwarded-For only when TRUST_PROXY says a reverse proxy sets it", () => {
    expect(loadConfig({ ...ok, TRUST_PROXY: "true" }).trustProxy).toBe(true);
    expect(loadConfig({ ...ok, TRUST_PROXY: "false" }).trustProxy).toBe(false);
    expect(loadConfig({ ...ok, TRUST_PROXY: "" }).trustProxy).toBe(false);
    // a value that is neither is said, not taken as "no": every visitor would share the proxy's address
    expect(() => loadConfig({ ...ok, TRUST_PROXY: "1" })).toThrowError(/TRUST_PROXY must be true or false/);
  });
  it("reads overrides", () => {
    expect(loadConfig({ ...ok, PORT: "9000", DB_PATH: "/data/x.db", COOKIE_SECURE: "false", FILES_DIR: "/data/f" }))
      .toMatchObject({ port: 9000, dbPath: "/data/x.db", cookieSecure: false, filesDir: "/data/f" });
  });
  it("reads Google 登入's client: both or neither (多帳號)", () => {
    const hosts = { PRIMARY_HOSTS: "paul.thinkspace.page" };
    expect(loadConfig({ ...ok, ...hosts, GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret" }).google)
      .toEqual({ clientId: "id.apps.googleusercontent.com", clientSecret: "secret" });
    // Google sends people back to PRIMARY_HOSTS' first host: without it there is nowhere (and every host is the primary's)
    expect(() => loadConfig({ ...ok, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })).toThrowError(/GOOGLE_CLIENT_ID needs PRIMARY_HOSTS/);
    expect(() => loadConfig({ ...ok, ...hosts, GOOGLE_CLIENT_ID: "id" })).toThrowError(/GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/);
    expect(() => loadConfig({ ...ok, GOOGLE_CLIENT_SECRET: "s" })).toThrowError(/GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/);
    expect(loadConfig({ ...ok, GOOGLE_BASE_URL: "http://127.0.0.1:9" }).googleBaseUrl).toBe("http://127.0.0.1:9");
    expect(() => loadConfig({ ...ok, NODE_ENV: "production", GOOGLE_BASE_URL: "http://127.0.0.1:9" })).toThrowError(/GOOGLE_BASE_URL/);
  });

  it("no longer reads ADMIN_HOST: the admin page is gone (2026-12-09), and a line left in .env is no error", () => {
    expect(loadConfig({ ...ok, ADMIN_HOST: "admin.thinkspace.page" })).not.toHaveProperty("adminHost");
  });

  it("takes the owner's password, the owner's Google email, or both: one of them at least", () => {
    const google = { PRIMARY_HOSTS: "bob.thinkspace.page", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
    const noPassword = { SESSION_SECRET: "s".repeat(32) };
    expect(loadConfig(ok)).toMatchObject({ ownerPassword: "12345678", ownerEmail: null });
    // Google alone: no password at all
    expect(loadConfig({ ...noPassword, ...google, OWNER_EMAIL: " Bob@Example.com " })).toMatchObject({ ownerPassword: null, ownerEmail: "bob@example.com" });
    expect(loadConfig({ ...noPassword, ...google, OWNER_PASSWORD: "", OWNER_EMAIL: "bob@example.com" }).ownerPassword).toBeNull();
    expect(loadConfig({ ...ok, ...google, OWNER_EMAIL: "bob@example.com" })).toMatchObject({ ownerPassword: "12345678", ownerEmail: "bob@example.com" });
    // neither: nobody could sign in
    expect(() => loadConfig({ ...noPassword, ...google })).toThrowError(/OWNER_PASSWORD or OWNER_EMAIL is required/);
    // a password given is still a real one
    expect(() => loadConfig({ ...noPassword, ...google, OWNER_PASSWORD: "short", OWNER_EMAIL: "bob@example.com" })).toThrowError(/OWNER_PASSWORD must be at least 8/);
    expect(() => loadConfig({ ...ok, ...google, OWNER_EMAIL: "not an email" })).toThrowError(/OWNER_EMAIL is not an email address/);
    // OWNER_EMAIL is taken up by a Google sign-in
    expect(() => loadConfig({ ...ok, OWNER_EMAIL: "bob@example.com" })).toThrowError(/OWNER_EMAIL needs Google/);
  });

  it("reads the owner's disk quota from QUOTA_BYTES; none when it is not set", () => {
    expect(loadConfig(ok).quotaBytes).toBeNull();
    expect(loadConfig({ ...ok, QUOTA_BYTES: "" }).quotaBytes).toBeNull();
    expect(loadConfig({ ...ok, QUOTA_BYTES: " 2147483648 " }).quotaBytes).toBe(2147483648);
    for (const bad of ["0", "-5", "1.5", "2GB", String(2 ** 40 + 1)]) {
      expect(() => loadConfig({ ...ok, QUOTA_BYTES: bad }), bad).toThrowError(/QUOTA_BYTES must be a whole number of bytes/);
    }
  });

  it("reads the primary account's hosts from PRIMARY_HOSTS (多帳號)", () => {
    expect(loadConfig({ ...ok, PRIMARY_HOSTS: "paul.thinkspace.page, localhost:8787 ,," }).primaryHosts)
      .toEqual(["paul.thinkspace.page", "localhost"]);
    expect(() => loadConfig({ ...ok, PRIMARY_HOSTS: "paul.thinkspace.page,not a host" })).toThrowError(/PRIMARY_HOSTS/);
  });
  it("serves a web build only when WEB_DIST is set", () => {
    expect(loadConfig(ok).webDist).toBeNull();
    expect(loadConfig({ ...ok, WEB_DIST: "/app/web/dist" }).webDist).toBe("/app/web/dist");
  });
  it("accepts an API token only when it is long enough", () => {
    expect(loadConfig(ok).apiToken).toBeNull();
    expect(() => loadConfig({ ...ok, THINK_API_TOKEN: "t".repeat(31) })).toThrowError(/THINK_API_TOKEN/);
    expect(loadConfig({ ...ok, THINK_API_TOKEN: "t".repeat(32) }).apiToken).toBe("t".repeat(32));
  });
  it("lets 存網址 reach private addresses only when asked to, for tests", () => {
    expect(loadConfig({ ...ok, IMPORT_ALLOW_PRIVATE: "1" }).importAllowPrivate).toBe(false);
    expect(loadConfig({ ...ok, IMPORT_ALLOW_PRIVATE: "true" }).importAllowPrivate).toBe(true);
    // it turns the check of fetched addresses off
    expect(() => loadConfig({ ...ok, IMPORT_ALLOW_PRIVATE: "true", NODE_ENV: "production" })).toThrowError(/IMPORT_ALLOW_PRIVATE/);
  });
  it("points translation at another Claude API only outside production (the e2e's fake)", () => {
    expect(loadConfig({ ...ok, ANTHROPIC_BASE_URL: "http://127.0.0.1:4010/" }).anthropicBaseUrl).toBe("http://127.0.0.1:4010/");
    expect(loadConfig({ ...ok, ANTHROPIC_BASE_URL: "", NODE_ENV: "production" }).anthropicBaseUrl).toBeNull();
    expect(() => loadConfig({ ...ok, ANTHROPIC_BASE_URL: "http://127.0.0.1:4010/", NODE_ENV: "production" }))
      .toThrowError(/ANTHROPIC_BASE_URL/);
    expect(() => loadConfig({ ...ok, ANTHROPIC_BASE_URL: "not a url" })).toThrowError(/ANTHROPIC_BASE_URL/);
  });
  it("points speech to text at another Groq only outside production (the e2e's fake)", () => {
    expect(loadConfig({ ...ok, GROQ_BASE_URL: "http://127.0.0.1:4011" }).groqBaseUrl).toBe("http://127.0.0.1:4011");
    expect(() => loadConfig({ ...ok, GROQ_BASE_URL: "http://127.0.0.1:4011", NODE_ENV: "production" })).toThrowError(/GROQ_BASE_URL/);
    expect(() => loadConfig({ ...ok, GROQ_BASE_URL: "ftp://x" })).toThrowError(/GROQ_BASE_URL/);
    for (const [name, key] of [["OPENAI_BASE_URL", "openaiBaseUrl"], ["CLOUDFLARE_BASE_URL", "cloudflareBaseUrl"]] as const) {
      expect(loadConfig({ ...ok, [name]: "http://127.0.0.1:4012" })[key]).toBe("http://127.0.0.1:4012");
      expect(() => loadConfig({ ...ok, [name]: "http://127.0.0.1:4012", NODE_ENV: "production" })).toThrowError(new RegExp(name));
      expect(() => loadConfig({ ...ok, [name]: "ftp://x" })).toThrowError(new RegExp(name));
    }
  });
  it("ignores the Notion settings an old .env may still have (Notion sync is gone)", () => {
    expect(loadConfig({ ...ok, NOTION_TOKEN: "tok", NOTION_PARENT_PAGE_ID: "page" })).toEqual(loadConfig(ok));
    expect(() => loadConfig({ ...ok, NOTION_TOKEN: "tok" })).not.toThrow();
  });

  it("lists every problem at once", () => {
    let err: unknown;
    try { loadConfig({ OWNER_PASSWORD: "short", PORT: "abc" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ConfigError);
    for (const name of ["OWNER_PASSWORD", "SESSION_SECRET", "PORT"]) expect((err as Error).message).toContain(name);
  });
});
