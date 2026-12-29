import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BACKGROUND_COLORS, PICKER_TEXT_COLORS, QUOTE_COLORS, bookmarkAddress, type BackgroundColor, type QuoteColor, type TextColor } from "@think/shared";
import { BACKGROUND_NAMES, TEXT_COLOR_HEX, TEXT_COLOR_NAMES } from "../cards/text-colors";
import { t } from "../i18n";
import { EDIT_MATH_EVENT } from "../cards/math-node";
import { MathPop } from "./MathPop";
import { isImeKey } from "../ui/ime";

type Block = "p" | "h1" | "h2" | "h3";
const BLOCKS: [Block, string][] = [["p", t("reader.paragraph")], ["h1", t("reader.heading1")], ["h2", t("reader.heading2")], ["h3", t("reader.heading3")]];
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const QUOTE_COLOR_NAMES: Record<QuoteColor, string> = { blue: t("reader.colorBlue"), green: t("reader.colorGreen"), purple: t("reader.colorPurple"), yellow: t("reader.colorYellow"), red: t("reader.colorRed") };
const KEY = MAC ? "⌘" : "Ctrl+";

/** the list closest around the cursor: in a bullet list inside a numbered one only 項目清單 shows, as toggling acts on it */
export function innermostList(e: Editor): "bulletList" | "orderedList" | null {
  const { $from } = e.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === "bulletList" || name === "orderedList") return name;
  }
  return null;
}

/** what the cursor sits in, read on every change of the editor */
function readState(e: Editor) {
  const list = innermostList(e);
  const heading = [1, 2, 3].find((level) => e.isActive("heading", { level }));
  return {
    block: (heading ? `h${heading}` : "p") as Block,
    bold: e.isActive("bold"), italic: e.isActive("italic"), strike: e.isActive("strike"), code: e.isActive("code"),
    link: e.isActive("link"), bulletList: list === "bulletList", orderedList: list === "orderedList",
    blockquote: e.isActive("blockquote"), codeBlock: e.isActive("codeBlock"), table: e.isActive("table"),
    color: (e.getAttributes("textColor").color as TextColor | undefined) ?? null,
    background: (e.getAttributes("textBackground").color as BackgroundColor | undefined) ?? null,
    quoteColor: (e.getAttributes("blockquote").color as QuoteColor | null | undefined) ?? null,
    href: (e.getAttributes("link").href as string | undefined) ?? "",
  };
}

/** http(s) and mailto stay as typed; a bare address gets https:// */
export function linkHref(typed: string): string | null {
  const s = typed.trim();
  if (!s) return null;
  if (/^(https?:\/\/|mailto:)/i.test(s)) return s;
  // another scheme (javascript:, data:) is refused; "localhost:3000" is a host and its port
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return null;
  return `https://${s.replace(/^\/+/, "")}`;
}

/**
 * The editing toolbar above an article: every format an article keeps when stored as markdown (headings, marks,
 * colours, links, lists, quotes, code, dividers, tables) and the 圖片／影片 button. Buttons keep focus and the
 * selection in the editor; the ones in effect where the cursor is show as pressed.
 */
export function ArticleToolbar({ editor, disabled, onPickFiles, onBookmark }: {
  editor: Editor; disabled: boolean; onPickFiles?(): void;
  /** puts a bookmark of the address typed in the link box (文章的書籤; none in the trial) */
  onBookmark?(url: string): void;
}) {
  const s = useEditorState({ editor, selector: ({ editor: e }) => readState(e) });
  const [open, setOpen] = useState<"color" | "background" | "quote" | "link" | "math" | null>(null);
  const mathButton = useRef<HTMLButtonElement>(null);
  const [href, setHref] = useState("");
  // where the open menu sits: under its button, inside the bar (the row of buttons scrolls, so menus live outside it)
  const [at, setAt] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const toggle = (which: "color" | "background" | "quote" | "link" | "math", from: HTMLElement, keepOpen = false) => {
    if (open === which && !keepOpen) { setOpen(null); return; }
    const outer = bar.current!.getBoundingClientRect();
    setAt(Math.max(0, Math.min(from.getBoundingClientRect().left - outer.left, outer.width - (which === "link" || which === "math" ? 360 : 200))));
    opener.current = from;
    setOpen(which);
  };
  // opened from the keyboard (focus on the button, not in the text): focus moves into the colours, the chosen one first
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open !== "color" && open !== "background" && open !== "quote") return;
    if (!bar.current?.contains(document.activeElement)) return;
    const pop = bar.current.querySelector<HTMLElement>(".text-color-pop");
    (pop?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? pop?.querySelector<HTMLElement>("button"))?.focus();
  }, [open]);
  // ← → ↑ ↓ (and Home, End) move between the colours
  const arrows = (e: React.KeyboardEvent<HTMLElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1
      : ["ArrowRight", "ArrowDown"].includes(e.key) ? (at + 1) % all.length
      : ["ArrowLeft", "ArrowUp"].includes(e.key) ? (at - 1 + all.length) % all.length : -1;
    if (next < 0) return;
    e.preventDefault();
    all[next]?.focus();
  };

  // a formula clicked in the article opens the 公式 box on it (cards/math-node.ts)
  useEffect(() => {
    const dom = editor.view.dom;
    const edit = () => { if (mathButton.current) toggle("math", mathButton.current, true); };
    dom.addEventListener(EDIT_MATH_EVENT, edit);
    return () => dom.removeEventListener(EDIT_MATH_EVENT, edit);
  });

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) setOpen(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const chain = () => editor.chain().focus();
  // a press must not move focus out of the editor, or the selection it acts on is gone
  const keep = { onMouseDown: (e: React.MouseEvent) => e.preventDefault() };
  const button = (label: string, icon: ReactNode, run: () => void, pressed?: boolean, opts: { shortcut?: string; off?: boolean } = {}) => (
    <button type="button" className="tool" aria-label={label} title={opts.shortcut ? `${label} ${opts.shortcut}` : label}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })} disabled={disabled || opts.off} {...keep}
      onClick={() => { setOpen(null); run(); }}>
      {icon}
    </button>
  );

  const setBlock = (block: Block) => {
    // not chain(): an arrow key in the select (Chrome on Windows and Linux changes the value without opening it) would
    // move focus into the text and leave the format set; the selection stays put while the editor is blurred
    if (block === "p") editor.chain().setParagraph().run();
    else editor.chain().setHeading({ level: Number(block[1]) as 1 | 2 | 3 }).run();
  };
  const pickColor = (color: TextColor | null) => {
    (color ? chain().setTextColor(color) : chain().unsetTextColor()).run();
    setOpen(null);
  };
  const pickBackground = (color: BackgroundColor | null) => {
    (color ? chain().setTextBackground(color) : chain().unsetTextBackground()).run();
    setOpen(null);
  };
  const pickQuoteColor = (color: QuoteColor | null) => {
    chain().setQuoteColor(color).run();
    setOpen(null);
  };
  const openLink = (from: HTMLElement) => {
    setHref(s?.href ?? "");
    toggle("link", from);
  };
  const applyLink = () => {
    const url = linkHref(href);
    if (!url) return;
    if (editor.state.selection.empty && !editor.isActive("link")) {
      chain().insertContent({ type: "text", text: href.trim(), marks: [{ type: "link", attrs: { href: url } }] }).run();
    } else {
      chain().extendMarkRange("link").setLink({ href: url }).run();
    }
    setOpen(null);
  };
  const removeLink = () => {
    chain().extendMarkRange("link").unsetLink().run();
    setOpen(null);
  };

  return (
    <div ref={bar} className="article-toolbar" role="toolbar" aria-label={t("reader.format")}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.preventDefault();
        const inPop = (e.target as HTMLElement).closest(".tool-pop") !== null;
        setOpen(null);
        // Esc in the colours goes back to the button that opened them; elsewhere, back to the text
        if (inPop && opener.current?.isConnected) opener.current.focus();
        else editor.commands.focus();
      }}>
      <div className="article-toolbar-row">
        <select aria-label={t("reader.blockFormat")} value={s?.block ?? "p"} disabled={disabled} onChange={(e) => setBlock(e.target.value as Block)}>
          {BLOCKS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
        <span className="tool-sep" />
        {button(t("reader.bold"), ICONS.bold, () => chain().toggleBold().run(), !!s?.bold, { shortcut: `${KEY}B` })}
        {button(t("reader.italic"), ICONS.italic, () => chain().toggleItalic().run(), !!s?.italic, { shortcut: `${KEY}I` })}
        {button(t("reader.strike"), ICONS.strike, () => chain().toggleStrike().run(), !!s?.strike)}
        {button(t("reader.inlineCode"), ICONS.code, () => chain().toggleCode().run(), !!s?.code)}
        <button type="button" className="tool" aria-label={t("cards.textColorLabel")} title={t("cards.textColorLabel")} aria-expanded={open === "color"}
          disabled={disabled} {...keep} onClick={(e) => toggle("color", e.currentTarget)}>
          {ICONS.color}
        </button>
        <button type="button" className="tool" aria-label={t("cards.textBackgroundLabel")} title={t("cards.textBackgroundLabel")} aria-expanded={open === "background"}
          disabled={disabled} {...keep} onClick={(e) => toggle("background", e.currentTarget)}>
          {ICONS.background}
        </button>
        <button type="button" className="tool" aria-label={t("reader.link")} title={t("reader.link")} aria-pressed={!!s?.link} aria-expanded={open === "link"}
          disabled={disabled} {...keep} onClick={(e) => openLink(e.currentTarget)}>
          {ICONS.link}
        </button>
        {button(t("reader.mention"), <span className="tool-mention" aria-hidden="true">[[</span>, () => chain().insertContent("[[").run(), undefined, { shortcut: t("reader.mentionHint"), off: !!s?.code || !!s?.codeBlock })}
        <span className="tool-sep" />
        {button(t("reader.bulletList"), ICONS.bulletList, () => chain().toggleBulletList().run(), !!s?.bulletList)}
        {button(t("reader.orderedList"), ICONS.orderedList, () => chain().toggleOrderedList().run(), !!s?.orderedList)}
        {button(t("reader.quote"), ICONS.quote, () => chain().toggleBlockquote().run(), !!s?.blockquote)}
        {s?.blockquote && <button type="button" className="tool" aria-label={t("reader.quoteColor")} title={t("reader.quoteColor")} aria-expanded={open === "quote"}
          disabled={disabled} {...keep} onClick={(e) => toggle("quote", e.currentTarget)}>
          <span className="tool-quote-color" style={s.quoteColor ? { background: `var(--quote-${s.quoteColor})` } : undefined} aria-hidden="true" />
        </button>}
        {button(t("reader.codeBlock"), ICONS.codeBlock, () => chain().toggleCodeBlock().run(), !!s?.codeBlock)}
        {button(t("reader.divider"), ICONS.rule, () => chain().setHorizontalRule().run())}
        <button ref={mathButton} type="button" className="tool" aria-label={t("reader.math")} title={t("reader.math")} aria-expanded={open === "math"}
          disabled={disabled || !!s?.code || !!s?.codeBlock} {...keep} onClick={(e) => toggle("math", e.currentTarget)}>
          {ICONS.math}
        </button>
        {button(t("reader.table"), ICONS.table, () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), undefined, { off: !!s?.table })}
        {onPickFiles && <span className="tool-sep" />}
        {onPickFiles && <button type="button" className="tool tool-text" aria-label={t("reader.media")} title={t("reader.addMedia")} disabled={disabled} {...keep}
          onClick={() => { setOpen(null); onPickFiles(); }}>
          {ICONS.media}<span>{t("reader.media")}</span>
        </button>}
      </div>
      {open === "color" && (
        <span className="tool-pop text-color-pop" style={{ left: at }} role="group" aria-label={t("reader.pickTextColor")} onKeyDown={arrows}>
          {[...PICKER_TEXT_COLORS, null].map((color) => {
            const name = color ? TEXT_COLOR_NAMES[color] : t("cards.colorDefault");
            return (
              <button key={color ?? "none"} type="button" className={`text-color${color ? "" : " none"}`}
                style={color ? { background: TEXT_COLOR_HEX[color] } : undefined}
                aria-label={t("cards.textColor", { name })} title={t("cards.textColor", { name })} aria-pressed={s?.color === color}
                {...keep} onClick={() => pickColor(color)} />
            );
          })}
        </span>
      )}
      {open === "background" && (
        <span className="tool-pop text-color-pop" style={{ left: at }} role="group" aria-label={t("reader.pickTextBackground")} onKeyDown={arrows}>
          {[...BACKGROUND_COLORS, null].map((color) => {
            const name = color ? BACKGROUND_NAMES[color] : t("cards.backgroundNone");
            const label = color ? t("cards.textBackground", { name }) : name;
            return (
              <button key={color ?? "none"} type="button" className={`text-color background${color ? ` tb-${color}` : " background-none"}`}
                aria-label={label} title={label} aria-pressed={s?.background === color}
                {...keep} onClick={() => pickBackground(color)} />
            );
          })}
        </span>
      )}
      {open === "quote" && (
        <span className="tool-pop text-color-pop" style={{ left: at }} role="group" aria-label={t("reader.pickQuoteColor")} onKeyDown={arrows}>
          {[...QUOTE_COLORS, null].map((color) => {
            const name = color ? QUOTE_COLOR_NAMES[color] : t("cards.colorDefault");
            return (
              <button key={color ?? "none"} type="button" className={`text-color${color ? "" : " quote-none"}`}
                style={color ? { background: `var(--quote-${color})` } : undefined}
                aria-label={t("reader.quoteColorOf", { name })} title={t("reader.quoteColorOf", { name })} aria-pressed={s?.quoteColor === color}
                {...keep} onClick={() => pickQuoteColor(color)} />
            );
          })}
        </span>
      )}
      {open === "math" && <MathPop key={editor.state.selection.from} editor={editor} left={at} onClose={() => setOpen(null)} />}
      {open === "link" && (
        <span className="tool-pop link-pop" style={{ left: at }}>
          <input type="text" inputMode="url" aria-label={t("reader.url")} placeholder="https://" value={href} autoFocus
            onChange={(e) => setHref(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeKey(e)) { e.preventDefault(); applyLink(); }
              if (e.key === "Escape") { e.preventDefault(); setOpen(null); editor.commands.focus(); }
            }} />
          <button type="button" className="sm primary" disabled={!linkHref(href)} onClick={applyLink}>{t("reader.apply")}</button>
          {onBookmark && !s?.link && editor.state.selection.empty && (
            <button type="button" className="sm" disabled={!bookmarkAddress(linkHref(href) ?? "")} title={t("reader.bookmarkHint")}
              onClick={() => { const url = bookmarkAddress(linkHref(href) ?? ""); setOpen(null); if (url) onBookmark(url); }}>{t("reader.bookmark")}</button>
          )}
          {s?.link && <button type="button" className="sm" onClick={removeLink}>{t("reader.removeLink")}</button>}
        </span>
      )}
    </div>
  );
}

const svg = (children: ReactNode, strokeWidth = 1.6) => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

const ICONS = {
  bold: svg(<path d="M5 3h5a3 3 0 010 6H5zM5 9h6a3 3 0 010 6H5z" />, 2),
  italic: svg(<path d="M8 3h6M4 15h6M11 3L7 15" />),
  strike: svg(<path d="M3 9h12M12.5 5.5C12 4 10.7 3 9 3 7 3 5.5 4.2 5.5 5.8c0 1.2.8 2 2 2.6M6 12.5c.5 1.5 1.6 2.5 3.2 2.5 2 0 3.5-1.1 3.5-2.8 0-.6-.2-1.1-.5-1.5" />),
  code: svg(<path d="M6.5 5L2.5 9l4 4M11.5 5l4 4-4 4" />),
  color: svg(<><path d="M5 12l4-9 4 9M6.4 9h5.2" /><rect x="3" y="14" width="12" height="2.2" rx="1" fill={TEXT_COLOR_HEX.red} stroke="none" /></>),
  // a marker pen over a yellow bar
  background: svg(<><path d="M10.5 2.5l4 4-6 6h-4v-4zM8 5l4 4" /><rect x="2" y="14.3" width="14" height="2.4" rx="1" fill="var(--tb-yellow)" stroke="var(--hl-yellow-bar)" strokeWidth="0.6" /></>),
  link: svg(<path d="M7.5 10.5a3 3 0 004.2 0l2.6-2.6a3 3 0 00-4.2-4.2l-.9.9M10.5 7.5a3 3 0 00-4.2 0l-2.6 2.6a3 3 0 004.2 4.2l.9-.9" />),
  bulletList: svg(<><path d="M7 4.5h8M7 9h8M7 13.5h8" /><circle cx="3.5" cy="4.5" r="1" fill="currentColor" /><circle cx="3.5" cy="9" r="1" fill="currentColor" /><circle cx="3.5" cy="13.5" r="1" fill="currentColor" /></>),
  orderedList: svg(<path d="M7.5 4.5h7.5M7.5 9h7.5M7.5 13.5h7.5M3 3.5l1-.5v3M2.8 8.2c.3-.4.7-.6 1.1-.5.6.1.8.7.4 1.2L2.8 10.5h2" />),
  // a pair of quotation marks
  quote: svg(<path d="M3 13.5V10c0-3 1.5-4.8 4.2-5.5l.5 1.2C6.3 6.2 5.6 7.1 5.5 8.5H7.8v5zM10 13.5V10c0-3 1.5-4.8 4.2-5.5l.5 1.2c-1.4.5-2.1 1.4-2.2 2.8h2.3v5z" fill="currentColor" stroke="none" />),
  codeBlock: svg(<><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M7 7l-2 2 2 2M11 7l2 2-2 2" /></>, 1.5),
  rule: svg(<><path d="M2.5 9h13" /><path d="M5 5h8M5 13h8" opacity="0.4" /></>),
  // a summation sign
  math: svg(<path d="M13.5 3.5h-9l5 5.5-5 5.5h9" />),
  table: svg(<><rect x="2.5" y="3" width="13" height="12" rx="1.5" /><path d="M2.5 7h13M2.5 11h13M7 7v8M11.5 7v8" /></>, 1.5),
  media: svg(<><rect x="2" y="3" width="14" height="12" rx="2" /><circle cx="6.5" cy="7" r="1.3" /><path d="M2.5 13l4-3.5 3 2.5 2.5-2 3.5 3" /></>, 1.5),
};
