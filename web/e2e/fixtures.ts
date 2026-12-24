import { createHash } from "node:crypto";
import type { ElementInput, ElementRecord } from "@think/shared";
import { newCard, newEmbed } from "../src/canvas/new-card";
import { toInput } from "../src/canvas/element-mapping";
import type { Page } from "playwright-core";
import type { Harness } from "./harness";

/**
 * A random z-order key for a hand-made element, valid as Excalidraw's fractional indices go: "a" and up to six
 * base-36 digits, with no trailing 0 (Excalidraw refuses such a key when it adds elements after it, as the old 白板 AI did:
 * one element in 36 had one, and that scenario failed now and then).
 */
export const randomIndex = () => `a${Math.random().toString(36).slice(2, 8).replace(/0+$/, "")}`;

export function card(kind: "sticky", text: string, at: { x: number; y: number }): ElementInput & { data: any } {
  const el = newCard(kind, at) as any;
  return toInput({ ...el, index: randomIndex(), customData: { kind, text } }) as any;
}

/** a web page or video centred on `at` */
export function embed(url: string, title: string, at: { x: number; y: number }): ElementInput & { data: any } {
  const el = newEmbed({ url, title }, at) as any;
  return toInput({ ...el, index: randomIndex() }) as any;
}

/** answers a page's requests to YouTube and to the given sites locally, so scenarios never reach the internet */
export async function fakeThirdParties(page: Page, sites: Record<string, string> = {}) {
  const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64");
  await page.route("https://i.ytimg.com/**", (r) => r.fulfill({ status: 200, contentType: "image/jpeg", body: jpeg }));
  await page.route("https://www.youtube-nocookie.com/**", (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<p>假的播放器</p>" }));
  for (const [origin, html] of Object.entries(sites)) {
    await page.route(`${origin}/**`, (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html }));
  }
}

/** an arrow bound from card a's right edge to card b's left edge; also updates both cards' boundElements */
export function arrowBetween(a: ElementInput & { data: any }, b: ElementInput & { data: any }): ElementInput {
  const id = `arrow${Math.random().toString(36).slice(2, 10)}`;
  const x = a.data.x + a.data.width + 8;
  const y = a.data.y + a.data.height / 2;
  const dx = b.data.x - 8 - x;
  const dy = b.data.y + b.data.height / 2 - y;
  a.data.boundElements = [...(a.data.boundElements ?? []), { id, type: "arrow" }];
  b.data.boundElements = [...(b.data.boundElements ?? []), { id, type: "arrow" }];
  return {
    id, kind: "shape", text: "",
    data: {
      ...base(id, "arrow", x, y, Math.abs(dx), Math.abs(dy)),
      points: [[0, 0], [dx, dy]], lastCommittedPoint: null, elbowed: false,
      startArrowhead: null, endArrowhead: "arrow",
      startBinding: { elementId: a.id, focus: 0, gap: 8 }, endBinding: { elementId: b.id, focus: 0, gap: 8 },
    },
  };
}

export function frame(name: string, x: number, y: number, width: number, height: number): ElementInput {
  const id = `frame${Math.random().toString(36).slice(2, 10)}`;
  return { id, kind: "frame", text: name, data: { ...base(id, "frame", x, y, width, height), name } };
}

function base(id: string, type: string, x: number, y: number, width: number, height: number) {
  return {
    id, type, x, y, width, height, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
    fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roundness: null, roughness: 0, opacity: 100,
    seed: 1, version: 1, versionNonce: 1, index: randomIndex(), isDeleted: false,
    groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false,
  };
}

/** one of Excalidraw's own shapes, filled so a click inside it selects it */
export function shapeElement(type: "rectangle" | "ellipse", x: number, y: number, width: number, height: number): ElementInput {
  const id = `${type}${Math.random().toString(36).slice(2, 10)}`;
  return { id, kind: "shape", text: "", data: { ...base(id, type, x, y, width, height), backgroundColor: "#a5d8ff" } };
}

export async function createSpace(h: Harness, name: string): Promise<string> {
  const space = await (await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name }) })).json();
  return space.id;
}

export async function putElements(h: Harness, spaceId: string, upserts: ElementInput[]) {
  for (let i = 0; i < upserts.length; i += 500) {
    const res = await h.api(`/api/spaces/${spaceId}/elements`, {
      method: "PUT", body: JSON.stringify({ upserts: upserts.slice(i, i + 500), deletes: [] }),
    });
    if (!res.ok) throw new Error(`seeding failed: ${res.status} ${await res.text()}`);
  }
}

export async function getElements(h: Harness, spaceId: string): Promise<ElementRecord[]> {
  return (await (await h.api(`/api/spaces/${spaceId}/elements`)).json()).elements;
}

/** an image element showing an uploaded file */
export function imageElement(fileId: string, x: number, y: number, width = 600, height = 400): ElementInput {
  const id = `img${Math.random().toString(36).slice(2, 10)}`;
  return {
    id, kind: "image", text: "",
    data: { ...base(id, "image", x, y, width, height), fileId, status: "saved", scale: [1, 1], crop: null },
  };
}

/** uploads raw image bytes as the owner and returns the file id */
export async function uploadImage(h: Harness, bytes: Buffer, type = "image/jpeg"): Promise<string> {
  const res = await h.api("/api/files", { method: "POST", headers: { "content-type": type }, body: new Uint8Array(bytes) });
  if (!res.ok) throw new Error(`upload failed: ${res.status} ${await res.text()}`);
  return (await res.json()).id;
}

/**
 * a book uploaded as the 書庫 page does: the file, and what the browser read in it, for a book's info (made here with
 * the same title unless given)
 */
export async function uploadEbook(h: Harness, file: Buffer, fields: { title: string; author?: string; cover?: Buffer; listedBookId?: string }) {
  let listedBookId = fields.listedBookId;
  if (!listedBookId) {
    const made = await h.api("/api/listed-books", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: fields.title }) });
    if (!made.ok) throw new Error(`book info failed: ${made.status} ${await made.text()}`);
    listedBookId = (await made.json()).id as string;
  }
  const boundary = `----think${Math.random().toString(36).slice(2)}`;
  const part = (name: string, value: Buffer | string, filename?: string, type?: string) => Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"${filename ? `; filename="${filename}"` : ""}\r\n`
      + `${type ? `Content-Type: ${type}\r\n` : ""}\r\n`),
    typeof value === "string" ? Buffer.from(value) : value, Buffer.from("\r\n"),
  ]);
  const body = Buffer.concat([
    part("file", file, "book", "application/octet-stream"), part("title", fields.title), part("listedBookId", listedBookId),
    ...(fields.author ? [part("author", fields.author)] : []), ...(fields.cover ? [part("cover", fields.cover, "cover.png", "image/png")] : []),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  const res = await h.api("/api/books", { method: "POST", headers: { "content-type": `multipart/form-data; boundary=${boundary}` }, body: new Uint8Array(body) });
  if (!res.ok) throw new Error(`book upload failed: ${res.status} ${await res.text()}`);
  return (await res.json()).book as { id: string; title: string; coverFileId?: string; format: string };
}

/** a free Excalidraw text on the canvas (not a card) */
export function textElement(text: string, x: number, y: number): ElementInput {
  const id = `text${Math.random().toString(36).slice(2, 10)}`;
  return {
    id, kind: "shape", text,
    data: {
      ...base(id, "text", x, y, 200, 25), text, originalText: text, fontSize: 20, fontFamily: 5,
      textAlign: "left", verticalAlign: "top", containerId: null, lineHeight: 1.25, autoResize: true,
    },
  };
}

/**
 * The navigation's light of where the changes are (SyncLight), the one on screen: the ribbon's on a wide screen, the
 * header's or a phone canvas's otherwise. save: the open canvases' worst save state (its data-save).
 */
export function syncLight(page: Page, save?: "saved" | "pending" | "saving" | "warning" | "error" | "blocked") {
  return page.locator(`.sync-light:visible${save ? `[data-save="${save}"]` : ""}`);
}

/** Claude's apps' callback: where the Claude connector's codes go (a page can catch the navigation there) */
export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
/** ChatGPT's stable callback (the site names itself in the answer, RFC 9207, so ChatGPT uses this one) */
export const CHATGPT_CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect";
export const PKCE_VERIFIER = "e2e-verifier-".padEnd(64, "x");
export const PKCE_CHALLENGE = createHash("sha256").update(PKCE_VERIFIER).digest("base64url");

/** the owner's session cookie for requests to the site as the browser reaches it */
export async function ownerCookie(h: Harness): Promise<string> {
  const res = await fetch(`${h.baseUrl}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: h.password }),
  });
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

/** registers a client as Claude (or, with its name and callback, ChatGPT) does (RFC 7591) */
export async function registerClaude(h: Harness, redirectUris = [CLAUDE_CALLBACK], name = "Claude") {
  const res = await fetch(`${h.baseUrl}/api/oauth/register`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: redirectUris }),
  });
  return { status: res.status, body: await res.json() };
}

/** the authorization request Claude (or ChatGPT, with its callback) sends the owner's browser with */
export const authorizeQuery = (h: Harness, clientId: string, state = "e2e-state", callback = CLAUDE_CALLBACK) => new URLSearchParams({
  response_type: "code", client_id: clientId, redirect_uri: callback, code_challenge: PKCE_CHALLENGE,
  code_challenge_method: "S256", state, resource: `${h.baseUrl}/mcp`, scope: "think",
});

/** swaps a code (or a refresh token) at the token endpoint, as a form */
export async function oauthToken(h: Harness, params: Record<string, string>) {
  const res = await fetch(`${h.baseUrl}/api/oauth/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString(),
  });
  return { status: res.status, body: await res.json() };
}

/**
 * The connector's whole dance without a browser: register, the owner allows (writing too, if so), the code is swapped.
 * Claude's by default; ChatGPT's with its name and callback.
 */
export async function connectClaude(h: Harness, o: { allowWrite?: boolean; name?: string; callback?: string } = {}) {
  const callback = o.callback ?? CLAUDE_CALLBACK;
  const { body: client } = await registerClaude(h, [callback], o.name);
  const cookie = await ownerCookie(h);
  const query = Object.fromEntries(authorizeQuery(h, client.client_id, undefined, callback));
  const allowed = await fetch(`${h.baseUrl}/api/oauth/authorize`, {
    method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ ...query, decision: "allow", allowWrite: o.allowWrite === true }),
  });
  const code = new URL((await allowed.json()).redirect).searchParams.get("code")!;
  const { body: tokens } = await oauthToken(h, {
    grant_type: "authorization_code", code, redirect_uri: callback, code_verifier: PKCE_VERIFIER, client_id: client.client_id,
  });
  return { clientId: client.client_id as string, tokens: tokens as { access_token: string; refresh_token: string } };
}

/** what 設定 calls each key */
const KEY_LABELS = { claude: "Claude API key", openai: "OpenAI API key", groq: "Groq API key", cloudflare: "Cloudflare API Token" } as const;

/**
 * Keeps AI keys in this page's browser as the owner does on 設定 (2026-11-18: the server tries each and keeps none;
 * they live in the browser's vault, one browser context at a time). Leaves the page on 設定.
 */
export async function keepAiKeys(h: Harness, page: Page, keys: Partial<Record<keyof typeof KEY_LABELS, string>>) {
  for (const [which, key] of Object.entries(keys)) {
    // the Groq key is on 設定 › Podcast 逐字稿, the others on 設定 › AI
    const part = which === "groq" ? "speech" : "ai";
    if (new URL(page.url()).pathname !== `/settings/${part}`) {
      await page.goto(`${h.baseUrl}/settings/${part}`);
      await (part === "ai" ? page.getByLabel("翻譯的模型", { exact: true }) : page.locator("#speech-model")).waitFor();
    }
    const label = KEY_LABELS[which as keyof typeof KEY_LABELS];
    if (which === "cloudflare") {
      // Cloudflare's is two fields: `<account>:<token>` as the browser keeps it
      const [account, token] = key!.split(":");
      if (!(await page.getByLabel("Account ID", { exact: true }).isVisible())) {
        const change = page.getByRole("button", { name: `更換 ${label}` });
        await ((await change.count()) ? change : page.getByRole("button", { name: `設定 ${label}` })).click();
      }
      await page.getByLabel("Account ID", { exact: true }).fill(account!);
      await page.getByLabel("API Token", { exact: true }).fill(token!);
    } else {
      const field = page.getByLabel(label, { exact: true });
      if (!(await field.isVisible())) {
        const change = page.getByRole("button", { name: `更換 ${label}` });
        await ((await change.count()) ? change : page.getByRole("button", { name: `設定 ${label}` })).click();
      }
      await field.fill(key!);
    }
    await page.getByRole("button", { name: `儲存 ${label}` }).click();
    await page.getByRole("status").getByText(`${label} 可以用，已存好。`).waitFor();
  }
}

/** what this page's browser keeps of the AI keys, as someone reading its storage would see it: every record's bytes as text */
export async function vaultContents(page: Page): Promise<string> {
  // as text: tsx would wrap named functions in a helper the page does not have
  return page.evaluate(`(async () => {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === "think-ai-keys")) return "";
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("think-ai-keys");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const rows = await new Promise((resolve, reject) => {
      const out = [];
      const cursor = db.transaction("vault").objectStore("vault").openCursor();
      cursor.onsuccess = () => { const c = cursor.result; if (!c) return resolve(out); out.push({ key: c.key, value: c.value }); c.continue(); };
      cursor.onerror = () => reject(cursor.error);
    });
    db.close();
    function text(v) {
      if (v instanceof CryptoKey) return "CryptoKey(extractable=" + v.extractable + ")";
      if (v instanceof ArrayBuffer) return new TextDecoder("latin1").decode(v);
      if (ArrayBuffer.isView(v)) return new TextDecoder("latin1").decode(v);
      if (v && typeof v === "object") return Object.values(v).map(text).join("|");
      return String(v);
    }
    return rows.map((r) => String(r.key) + "=" + text(r.value)).join("\\n");
  })()`);
}

/** 文件裡上傳的 PDF (as the reader's upload sends it): a PDF article, with the words given */
export async function uploadPdfArticle(h: Harness, file: Buffer, fields: { title: string; words?: string; folderId?: string; fileName?: string }) {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(file)], { type: "application/pdf" }), fields.fileName ?? `${fields.title}.pdf`);
  form.set("title", fields.title);
  form.set("words", fields.words ?? "");
  if (fields.folderId) form.set("folderId", fields.folderId);
  const sent = new Request("http://localhost/", { method: "POST", body: form });
  const res = await h.api("/api/pdfs", { method: "POST", headers: { "content-type": sent.headers.get("content-type")! }, body: await sent.arrayBuffer() });
  if (res.status !== 201 && res.status !== 200) throw new Error(`a PDF article not uploaded: ${res.status} ${await res.text()}`);
  return (await res.json()) as { article: { id: string; pdfId: string; title: string }; existing: boolean };
}
