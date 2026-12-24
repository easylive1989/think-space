import { Node, mergeAttributes, type Editor } from "@tiptap/core";
import { bookmarkAddress, bookmarkQuote, shownAddress, type Bookmark } from "@think/shared";
import { t } from "../i18n";

/**
 * 文章的書籤 (2026-11-22): a card for a web page in an article, as Notion's bookmark: its picture, title, description
 * and address. Kept in the markdown as a quote (shared/src/bookmark.ts); the editor reads one as this block, from
 * ArticleQuote's parsing (cards/markdown.ts), and writes it back as that quote.
 */

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** an upload's id, as a bookmark's picture is (anything else, pasted from elsewhere, is no picture) */
const PICTURE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** where a bookmark's picture is shown from: the site's own upload */
const pictureSrc = (id: string) => `/api/files/${id}/display`;

/** a bookmark's inside, the same in the reader and the editor: picture, title (the address when it has none), words */
function bookmarkInnerHtml(b: Bookmark): string {
  const address = shownAddress(b.url);
  const picture = b.image && PICTURE_ID.test(b.image)
    ? `<span class="bookmark-image"><img src="${escapeHtml(pictureSrc(b.image))}" alt="" loading="lazy"></span>` : "";
  const description = b.description ? `<span class="bookmark-desc">${escapeHtml(b.description)}</span>` : "";
  return `${picture}<span class="bookmark-text"><span class="bookmark-title">${escapeHtml(b.title || address)}</span>${description}`
    + `<span class="bookmark-url">${escapeHtml(address)}</span></span>`;
}

/** a bookmark as the reader shows it: the whole card a link to the page, opened in a new tab */
export const bookmarkHtml = (b: Bookmark) =>
  `<a class="bookmark" data-bookmark="" href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer">${bookmarkInnerHtml(b)}</a>\n`;

/** the bookmark a node's attributes are; a picture that is not an upload's id is none */
const bookmarkOfAttrs = (attrs: Record<string, unknown>): Bookmark => ({
  url: String(attrs.url ?? ""), title: String(attrs.title ?? ""), description: String(attrs.description ?? ""),
  ...(typeof attrs.image === "string" && PICTURE_ID.test(attrs.image) ? { image: attrs.image } : {}),
});

/**
 * a bookmark's attributes from HTML: the editor's own (div) or the reader's (a, copied out of an article); false (not
 * a bookmark) for an address a bookmark cannot keep, and no picture but an upload of the site's
 */
function attrsFromHtml(el: HTMLElement): Record<string, unknown> | false {
  const reader = el.tagName === "A";
  const url = bookmarkAddress((reader ? el.getAttribute("href") : el.getAttribute("data-bookmark")) ?? "");
  if (!url) return false;
  const text = (cls: string) => el.querySelector(`.${cls}`)?.textContent ?? "";
  const picture = reader ? /^\/api\/files\/([A-Za-z0-9_-]{1,64})\/display$/.exec(el.querySelector("img")?.getAttribute("src") ?? "")?.[1] : el.getAttribute("data-image");
  const title = reader ? text("bookmark-title") : el.getAttribute("data-title") ?? "";
  return {
    url,
    // the reader shows the address where a page has no title
    title: reader && title === shownAddress(url) ? "" : title,
    description: reader ? text("bookmark-desc") : el.getAttribute("data-description") ?? "",
    image: picture && PICTURE_ID.test(picture) ? picture : null,
  };
}

/** the bookmark at `pos` made a line with a text link to its page, named by its title (else its address) */
export function bookmarkToLink(editor: Editor, pos: number): boolean {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "bookmark") return false;
  const b = bookmarkOfAttrs(node.attrs);
  return editor.chain().focus().insertContentAt({ from: pos, to: pos + node.nodeSize }, {
    type: "paragraph", content: [{ type: "text", text: b.title || shownAddress(b.url), marks: [{ type: "link", attrs: { href: b.url } }] }],
  }).run();
}

const data = (name: string) => ({
  default: name === "image" ? null : "",
  // read with the rest, checked, by the element's rule (attrsFromHtml)
  parseHTML: () => null,
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [`data-${name}`]: attrs[name] } : {}),
});

export const BookmarkNode = Node.create({
  name: "bookmark",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes: () => ({
    url: { default: "", parseHTML: () => null, renderHTML: (a) => ({ "data-bookmark": a.url }) },
    title: data("title"),
    description: data("description"),
    image: data("image"),
    /** which bookmark a page's details are on their way to (reader/bookmarks.ts); never kept */
    key: { default: null, rendered: false },
  }),

  parseHTML: () => [{ tag: "div[data-bookmark]", getAttrs: attrsFromHtml }, { tag: "a[data-bookmark]", getAttrs: attrsFromHtml, priority: 1100 }],

  renderHTML({ HTMLAttributes, node }) {
    const box = document.createElement("div");
    for (const [k, v] of Object.entries(mergeAttributes({ class: "bookmark" }, HTMLAttributes))) box.setAttribute(k, String(v));
    box.innerHTML = bookmarkInnerHtml(bookmarkOfAttrs(node.attrs));
    return box;
  },

  renderMarkdown: (node) => bookmarkQuote(bookmarkOfAttrs(node.attrs ?? {})),

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.className = "bookmark-edit";
      dom.contentEditable = "false";
      const card = document.createElement("div");
      card.className = "bookmark";
      card.setAttribute("data-bookmark", node.attrs.url);
      const draw = (attrs: Record<string, unknown>) => {
        card.innerHTML = bookmarkInnerHtml(bookmarkOfAttrs(attrs));
        // the page is being read (reader/bookmarks.ts's key): it shows its address until then
        dom.classList.toggle("loading", !!attrs.key);
        dom.setAttribute("aria-busy", attrs.key ? "true" : "false");
      };
      draw(node.attrs);
      const tools = document.createElement("span");
      tools.className = "bookmark-tools";
      const button = (label: string, run: () => void) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "sm";
        b.textContent = label;
        // keeps the editor's selection: the button acts on its own bookmark
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", (e) => {
          e.preventDefault();
          if (editor.isEditable) run();
        });
        return b;
      };
      const at = () => (typeof getPos === "function" ? getPos() : undefined);
      tools.append(
        button(t("cards.toLink"), () => { const pos = at(); if (pos !== undefined) bookmarkToLink(editor, pos); }),
        button(t("cards.remove"), () => {
          const pos = at();
          if (pos !== undefined) editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
        }),
      );
      dom.append(card, tools);
      return {
        dom,
        update(updated) {
          if (updated.type.name !== "bookmark") return false;
          node = updated;
          card.setAttribute("data-bookmark", updated.attrs.url);
          draw(updated.attrs);
          return true;
        },
        stopEvent: (e) => (e.target as HTMLElement | null)?.closest?.(".bookmark-tools") != null,
        ignoreMutation: () => true,
      };
    };
  },
});
