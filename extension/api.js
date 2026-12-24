/** the server takes a body of up to 5 MB */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;

/** the site's origin from what was typed or saved in the options (http(s) only), or undefined: none was, so there is no site */
export function serverOrigin(input) {
  try {
    const u = new URL(String(input).trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : undefined;
  } catch { return undefined; }
}

const REFUSED = {
  invalid_url: "這個頁面不能剪輯（只能存 http 或 https 的網頁）。",
  no_content: "這頁找不到正文，可以選取想存的部分再試一次。",
  too_large: "這頁太大了，可以選取想存的部分再試一次。",
  payload_too_large: "這頁太大了，可以選取想存的部分再試一次。",
  busy: "伺服器正在處理很多網頁，請稍後再試。",
  invalid_body: "送出的內容不對，請回報這個問題。",
};

/**
 * Sends a page to POST /api/articles/clip with the site's login cookie. Answers one of
 * { kind: "saved" | "existing", articleUrl, title }, { kind: "login", loginUrl } or { kind: "error", message }.
 */
export async function sendClip(server, page, { selection = false, fetch: send = fetch } = {}) {
  const html = selection ? page.selection : page.html;
  const body = JSON.stringify({ url: page.url, title: page.title, html, selection });
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return { kind: "error", message: REFUSED.too_large };
  let res;
  try {
    res = await send(`${server}/api/articles/clip`, {
      method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body,
    });
  } catch {
    return { kind: "error", message: `連不到 ${server}，檢查網路或選項裡的網址。` };
  }
  if (res.status === 401) return { kind: "login", loginUrl: `${server}/login` };
  let answer = {};
  try { answer = await res.json(); } catch { /* not JSON */ }
  if (res.ok && answer.article) {
    // still in the inbox (where a clip goes), or kept in 文件 before
    const at = answer.article.inboxSince !== undefined ? "inbox/read" : "read";
    return { kind: answer.existing ? "existing" : "saved", articleUrl: `${server}/${at}/${answer.article.id}`, title: answer.article.title };
  }
  return { kind: "error", message: REFUSED[answer.error] ?? `存不起來（${res.status}${answer.error ? ` ${answer.error}` : ""}）。` };
}

/**
 * A YouTube video's address (watch?v= or /shorts/), or undefined. The site may ask the extension to open and clip
 * these alone (background.js): the inbox saves a video as the clipper would, transcript and all.
 */
export function videoAddress(input) {
  let u;
  try { u = new URL(String(input)); } catch { return undefined; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
  if (u.hostname !== "youtube.com" && !u.hostname.endsWith(".youtube.com")) return undefined;
  const video = u.pathname === "/watch" ? u.searchParams.get("v") : u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : null;
  return video ? u.href : undefined;
}
