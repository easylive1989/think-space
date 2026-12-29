import { hostnameOf } from "./domain/account";

export interface Config {
  port: number;
  dbPath: string;
  /** processed images live here (spec 5.4) */
  filesDir: string;
  /** the owner's password (OWNER_PASSWORD); null: none, the owner signs in with Google alone (OWNER_EMAIL) */
  ownerPassword: string | null;
  /**
   * the owner's Google email (OWNER_EMAIL): the first Google account with this verified email that signs in becomes
   * the owner's, while the owner has none linked; after that the account is known by its `sub` alone. null: Google is
   * linked from 設定 › 帳號, signed in with the password
   */
  ownerEmail: string | null;
  /** the owner's disk quota in bytes (QUOTA_BYTES): images, books, videos, attachments and the database; null: none */
  quotaBytes: number | null;
  sessionSecret: string;
  cookieSecure: boolean;
  /**
   * TRUST_PROXY: a reverse proxy stands in front and writes the visitor's address last in X-Forwarded-For, so the limits
   * on guessing tell visitors apart by it. false: the header is anyone's to write, so the connection's address is used
   */
  trustProxy: boolean;
  /** the web build to serve (production); null when a dev server serves it instead */
  webDist: string | null;
  /** a bearer token that acts as the owner (the think CLI); null turns token access off */
  apiToken: string | null;
  /** lets 存網址 reach this machine and the private network: for tests and e2e only, never in production */
  importAllowPrivate: boolean;
  /** where the Claude API is: null for Anthropic's; another address (the e2e's fake) is taken only outside production */
  anthropicBaseUrl: string | null;
  /** a stand-in for Groq, for tests and e2e only */
  groqBaseUrl: string | null;
  /** a stand-in for OpenAI, for tests and e2e only */
  openaiBaseUrl: string | null;
  /** Cloudflare Workers AI's API somewhere else: the e2e's fake (web/e2e/fake-cloudflare.ts), never in production */
  cloudflareBaseUrl: string | null;
  /** where images, books and the daily snapshot are backed up (Cloudflare R2); null: no backup at all */
  backup: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string } | null;
  /** the config Litestream runs with (set by deploy/entrypoint.sh); null when Litestream is not running */
  litestreamConfig: string | null;
  /**
   * 多帳號: the hosts the primary account (Paul's) answers on (PRIMARY_HOSTS, comma separated). Empty: it answers
   * every host no other account has, as before accounts
   */
  primaryHosts: string[];
  /** Google 登入 (多帳號 Task 2): the OAuth client (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET); null: password only */
  google: { clientId: string; clientSecret: string } | null;
  /** a stand-in for Google, for tests and e2e only */
  googleBaseUrl: string | null;
  /**
   * 多帳號 Task 4: the Litestream config that restores one account's database (deploy/litestream/*-account.yml, set by
   * deploy/entrypoint.sh; ACCOUNT_ID and ACCOUNT_DB_PATH say which); null when Litestream is not running
   */
  litestreamAccountConfig: string | null;
}

export class ConfigError extends Error {}

/** no quota is larger than this (a mistyped number) */
const QUOTA_MAX_BYTES = 2 ** 40;

/** Reads settings from environment variables, reporting every invalid one at once. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];

  // the owner signs in with a password, with Google (OWNER_EMAIL says whose Google account), or either
  const ownerPassword = env.OWNER_PASSWORD || null;
  if (ownerPassword !== null && ownerPassword.length < 8) problems.push("OWNER_PASSWORD must be at least 8 characters");
  const ownerEmail = env.OWNER_EMAIL?.trim().toLowerCase() || null;
  if (ownerEmail !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) problems.push("OWNER_EMAIL is not an email address");
  if (ownerPassword === null && ownerEmail === null) problems.push("OWNER_PASSWORD or OWNER_EMAIL is required (nobody could sign in)");

  let quotaBytes: number | null = null;
  if (env.QUOTA_BYTES?.trim()) {
    const bytes = Number(env.QUOTA_BYTES.trim());
    if (Number.isSafeInteger(bytes) && bytes > 0 && bytes <= QUOTA_MAX_BYTES) quotaBytes = bytes;
    else problems.push(`QUOTA_BYTES must be a whole number of bytes, from 1 to ${QUOTA_MAX_BYTES}`);
  }

  const sessionSecret = env.SESSION_SECRET ?? "";
  if (sessionSecret.length < 32) problems.push("SESSION_SECRET must be at least 32 characters");

  // a value misread as "no" behind a proxy would make every visitor one (the proxy), locked out together: so it is said
  const trustProxy = env.TRUST_PROXY?.trim() || "false";
  if (trustProxy !== "true" && trustProxy !== "false") problems.push("TRUST_PROXY must be true or false");

  const port = Number(env.PORT ?? "8787");
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("PORT must be an integer between 1 and 65535");

  const apiToken = env.THINK_API_TOKEN || null;
  if (apiToken && apiToken.length < 32) problems.push("THINK_API_TOKEN must be at least 32 characters");

  // the owner's Claude key goes wherever this points, so in production it is never taken from the environment
  const anthropicBaseUrl = env.ANTHROPIC_BASE_URL || null;
  if (anthropicBaseUrl && env.NODE_ENV === "production") {
    problems.push("ANTHROPIC_BASE_URL is for tests only and must not be set in production");
  } else if (anthropicBaseUrl && !/^https?:\/\//.test(anthropicBaseUrl)) {
    problems.push("ANTHROPIC_BASE_URL must be an http(s) URL");
  }

  // the owner's Groq key likewise
  const groqBaseUrl = env.GROQ_BASE_URL || null;
  if (groqBaseUrl && env.NODE_ENV === "production") {
    problems.push("GROQ_BASE_URL is for tests only and must not be set in production");
  } else if (groqBaseUrl && !/^https?:\/\//.test(groqBaseUrl)) {
    problems.push("GROQ_BASE_URL must be an http(s) URL");
  }

  // the owner's OpenAI key likewise
  const testOnly = (name: "OPENAI_BASE_URL" | "GOOGLE_BASE_URL" | "CLOUDFLARE_BASE_URL") => {
    const url = env[name] || null;
    if (url && env.NODE_ENV === "production") problems.push(`${name} is for tests only and must not be set in production`);
    else if (url && !/^https?:\/\//.test(url)) problems.push(`${name} must be an http(s) URL`);
    return url;
  };
  // it turns the check of the addresses pages are fetched from off
  if (env.IMPORT_ALLOW_PRIVATE === "true" && env.NODE_ENV === "production") {
    problems.push("IMPORT_ALLOW_PRIVATE is for tests only and must not be set in production");
  }
  const openaiBaseUrl = testOnly("OPENAI_BASE_URL");
  // 生圖 with Cloudflare Workers AI: the owner's token would go wherever this points
  const cloudflareBaseUrl = testOnly("CLOUDFLARE_BASE_URL");
  // who signs in is whatever this answers, so it is never taken in production either
  const googleBaseUrl = testOnly("GOOGLE_BASE_URL");

  // Google 登入: both or neither, so half a configuration never quietly means password only
  const googleClientId = env.GOOGLE_CLIENT_ID || "";
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET || "";
  if (!!googleClientId !== !!googleClientSecret) problems.push("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET go together");

  // R2_BUCKET turns the backup on, as in deploy/entrypoint.sh; then the other three must be there too, so half a
  // configuration never quietly means no backup
  const r2 = { R2_ACCOUNT_ID: env.R2_ACCOUNT_ID || "", R2_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID || "",
    R2_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY || "", R2_BUCKET: env.R2_BUCKET || "" };
  const r2Given = r2.R2_BUCKET !== "";
  if (r2Given) for (const [name, value] of Object.entries(r2)) if (!value) problems.push(`${name} is required when R2_BUCKET is set`);

  const primaryHosts: string[] = [];
  for (const raw of (env.PRIMARY_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean)) {
    const name = hostnameOf(raw);
    if (name) { if (!primaryHosts.includes(name)) primaryHosts.push(name); } else problems.push(`PRIMARY_HOSTS: not a host name: ${raw}`);
  }

  // Google sends people back to PRIMARY_HOSTS' first host alone; and without it the primary account answers any host,
  // so a sign-in could be sent anywhere
  if (googleClientId && primaryHosts.length === 0) problems.push("GOOGLE_CLIENT_ID needs PRIMARY_HOSTS (its first host is where Google sends people back)");
  // OWNER_EMAIL is taken up by a Google sign-in: without Google 登入 it would let nobody in
  if (ownerEmail !== null && !googleClientId) problems.push("OWNER_EMAIL needs Google 登入 (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PRIMARY_HOSTS)");
  if (problems.length) throw new ConfigError(`Invalid configuration:\n- ${problems.join("\n- ")}`);

  return {
    port,
    dbPath: env.DB_PATH || "./data/think.db",
    filesDir: env.FILES_DIR || "./data/files",
    ownerPassword,
    ownerEmail,
    quotaBytes,
    sessionSecret,
    cookieSecure: env.COOKIE_SECURE !== "false",
    trustProxy: trustProxy === "true",
    webDist: env.WEB_DIST || null,
    apiToken,
    importAllowPrivate: env.IMPORT_ALLOW_PRIVATE === "true",
    anthropicBaseUrl,
    groqBaseUrl,
    openaiBaseUrl,
    cloudflareBaseUrl,
    backup: r2Given
      ? { accountId: r2.R2_ACCOUNT_ID, accessKeyId: r2.R2_ACCESS_KEY_ID, secretAccessKey: r2.R2_SECRET_ACCESS_KEY, bucket: r2.R2_BUCKET }
      : null,
    litestreamConfig: env.LITESTREAM_CONFIG || null,
    primaryHosts,
    google: googleClientId && googleClientSecret ? { clientId: googleClientId, clientSecret: googleClientSecret } : null,
    googleBaseUrl,
    litestreamAccountConfig: env.LITESTREAM_ACCOUNT_CONFIG || null,
  };
}
