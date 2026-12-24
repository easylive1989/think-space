/**
 * X's web app (x.com, 2026-12) no longer marks its markup with data-testid, which is all Defuddle's X extractors
 * look for, so a post or an X Article fell to the generic extractor: the whole conversation as one list, X's
 * buttons and counts in the text. This picks the post the page is about out of X's own markup and hands Defuddle a
 * plain page of just that. Only what X marks for itself is read (data-article-part, lang, the post's own time link,
 * links to the author), never class names; server/scripts/x-contract.ts checks the live site still has them.
 */

export const X_POST_ID = "think-x-post";

const X_HOSTS = new Set(["x.com", "twitter.com"]);
const POST_PATH = /^\/(\w{1,15})\/(?:status|article)\/(\d+)/;

/** the post's author and id when the address is a post (or an X Article) on X, else null */
export function xPostAddress(url: string): { user: string; id: string } | null {
  let address: URL;
  try { address = new URL(url); } catch { return null; }
  const host = address.hostname.replace(/^(www|mobile)\./, "");
  if (!X_HOSTS.has(host)) return null;
  const match = POST_PATH.exec(address.pathname);
  return match ? { user: match[1]!, id: match[2]! } : null;
}

const pathOf = (href: string | null) => {
  if (!href) return "";
  try { return new URL(href, "https://x.com").pathname.replace(/\/$/, ""); } catch { return ""; }
};

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (text: string) => escapeText(text).replace(/"/g, "&quot;");
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** the article on the page that is the post at the address: the one whose time links to it, as X marks the page's own */
function focalPost(document: Document, user: string, id: string): Element | null {
  const own = `/${user.toLowerCase()}/status/${id}`;
  for (const a of document.querySelectorAll("article a[href]")) {
    if (pathOf(a.getAttribute("href")).toLowerCase() === own && a.getAttribute("aria-current") === "page") {
      return a.closest("article");
    }
  }
  // an X Article's own page (/user/article/id) has no time link of its own
  return document.querySelector("[data-article-part=\"body\"]")?.closest("article") ?? null;
}

/** "Name (@handle)": the name links to the author and does not start with @, the handle is the one that does */
function authorOf(post: Element, user: string): string {
  const profile = `/${user.toLowerCase()}`;
  const names = [...post.querySelectorAll("a[href]")]
    .filter((a) => pathOf(a.getAttribute("href")).toLowerCase() === profile)
    .map((a) => words(a))
    .filter(Boolean);
  const handle = names.find((n) => n.startsWith("@")) ?? `@${user}`;
  const name = names.find((n) => !n.startsWith("@"));
  return name ? `${name} (${handle})` : handle;
}

/** a post's text keeps its line breaks (X draws it pre-wrapped): an empty line is a new paragraph, a line break a <br> */
function postText(el: Element): string {
  const html = el.innerHTML;
  return html.split(/\n\s*\n/).map((part) => `<p>${part.replace(/\n/g, "<br>")}</p>`).join("");
}

/** pictures the post itself carries: X's media, not avatars, not the cover of a post or article it links to */
function postPictures(post: Element, own: string): string {
  return [...post.querySelectorAll("img[src]")].filter((img) => {
    let src: URL;
    try { src = new URL(img.getAttribute("src")!); } catch { return false; }
    if (src.hostname !== "pbs.twimg.com" || !src.pathname.startsWith("/media/")) return false;
    const link = img.closest("a[href]");
    const to = link ? pathOf(link.getAttribute("href")).toLowerCase() : "";
    return !to.includes("/status/") || to.startsWith(own);
  }).map((img) => `<p><img src="${escapeAttr(img.getAttribute("src")!)}" alt="${escapeAttr(img.getAttribute("alt") ?? "")}"></p>`)
    .join("");
}

/**
 * A plain page of the post at the address (an X Article: its lead, cover and text) for Defuddle to read with
 * contentSelector #think-x-post, or null when the address is not a post on X or the page does not have it as
 * expected (then Defuddle reads the page as it is).
 */
export function xPostPage(document: Document, url: string): string | null {
  const address = xPostAddress(url);
  if (!address) return null;
  const post = focalPost(document, address.user, address.id);
  if (!post) return null;
  const author = authorOf(post, address.user);
  const lead = [...post.querySelectorAll("[lang]")].find((el) => !el.closest("[data-article-part]") && words(el));
  const body = post.querySelector("[data-article-body-html]");
  let title = words(document.querySelector("title"));
  let content: string;
  if (body) {
    title = words(post.querySelector("[data-article-part=\"title\"]")) || title;
    const cover = post.querySelector("[data-article-part=\"cover\"] img[src]");
    content = [
      lead ? `<p><em>${escapeText(words(lead))}</em></p>` : "",
      cover ? `<p><img src="${escapeAttr(cover.getAttribute("src")!)}" alt="${escapeAttr(cover.getAttribute("alt") ?? "")}"></p>` : "",
      body.innerHTML,
    ].join("");
  } else {
    if (!lead) return null;
    content = postText(lead) + postPictures(post, `/${address.user.toLowerCase()}/status/${address.id}`);
  }
  return `<!doctype html><html><head><title>${escapeText(title)}</title><meta name="author" content="${escapeAttr(author)}">`
    + `<meta property="og:site_name" content="X"></head><body><div id="${X_POST_ID}">${content}</div></body></html>`;
}
