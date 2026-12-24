import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import { Suggestion, exitSuggestion, type SuggestionProps } from "@tiptap/suggestion";
import { MentionMenu, type MentionMenuHandle, type MentionMenuProps } from "./MentionMenu";
import { putBoardEmbed } from "./board-embed-node";

const key = new PluginKey("mentionSuggest");

type Picked = { id: string; label: string; embed?: boolean };

/**
 * `[[` opens the mention menu; picking replaces "[[query" with a mention node. With `embedBoards` (an article's
 * editor), a board can be picked to be embedded instead: a block of its own (文章裡的白板)
 */
export function mentionSuggest(opts: {
  spaceId: string;
  embedBoards?: boolean;
  /** 建立卡片「…」 at the end of the menu: asks for the card; `put` mentions it where "[[query" was */
  createCard?: (query: string, put: (card: { id: string; label: string }) => void) => void;
}) {
  return Extension.create({
    name: "mentionSuggest",
    addProseMirrorPlugins() {
      return [Suggestion<unknown, Picked>({
        pluginKey: key,
        editor: this.editor,
        char: "[[",
        allowSpaces: true,
        startOfLine: false,
        // Chinese has no spaces: "原文[[認" opens the menu too
        allowedPrefixes: null,
        // the menu searches by itself
        items: () => [],
        command: ({ editor, range, props }) => {
          if (props.embed) { putBoardEmbed(editor, range, props.id); return; }
          editor.chain().focus().deleteRange(range)
            .insertContent([{ type: "mentionLink", attrs: { id: props.id, label: props.label } }, { type: "text", text: " " }])
            .run();
        },
        render: () => {
          let renderer: ReactRenderer<MentionMenuHandle, MentionMenuProps> | null = null;
          const menuProps = (p: SuggestionProps<unknown, Picked>): MentionMenuProps => {
            const rect = p.clientRect?.();
            return {
              query: p.query,
              spaceId: opts.spaceId,
              position: menuPlace(rect),
              onPick: (target) => p.command(target),
              ...(opts.embedBoards ? { onEmbed: (target: { id: string; label: string }) => p.command({ ...target, embed: true }) } : {}),
              ...(opts.createCard ? { onCreate: (query: string) => create(p, query) } : {}),
              onClose: () => exitSuggestion(p.editor.view, key),
            };
          };
          const create = (p: SuggestionProps<unknown, Picked>, query: string) => {
            const editor = p.editor;
            const { from, to } = p.range;
            exitSuggestion(editor.view, key);
            opts.createCard!(query, (card) => {
              // "[[query" is still there unless the text moved under it while the card was being made
              const typed = editor.state.doc.textBetween(from, Math.min(to, editor.state.doc.content.size), "");
              const range = typed.startsWith("[[") ? { from, to } : { from: editor.state.selection.from, to: editor.state.selection.from };
              editor.chain().focus().deleteRange(range)
                .insertContent([{ type: "mentionLink", attrs: { id: card.id, label: card.label } }, { type: "text", text: " " }])
                .run();
            });
          };
          return {
            onStart: (p) => { renderer = new ReactRenderer(MentionMenu, { editor: p.editor, props: menuProps(p) }); },
            onUpdate: (p) => { renderer?.updateProps(menuProps(p)); },
            onKeyDown: (p) => renderer?.ref?.onKeyDown(p.event.key, p.event.shiftKey) ?? false,
            onExit: () => { renderer?.destroy(); renderer = null; },
          };
        },
      })];
    },
  });
}

/** where the menu opens: under the caret, kept inside the screen; above it when there is no room below (a phone's
    keyboard is up) and there is above */
function menuPlace(rect: DOMRect | null | undefined): { left: number; top: number } | { left: number; bottom: number } {
  const width = Math.min(MENU_WIDTH, window.innerWidth - 2 * MENU_EDGE);
  const left = Math.min(Math.max(rect?.left ?? 0, MENU_EDGE), Math.max(window.innerWidth - MENU_EDGE - width, MENU_EDGE));
  const seen = window.visualViewport?.height ?? window.innerHeight;
  const below = seen - (rect?.bottom ?? 0);
  if (rect && below < MENU_HEIGHT + 8 && rect.top > below) return { left, bottom: window.innerHeight - rect.top + 4 };
  return { left, top: (rect?.bottom ?? 0) + 4 };
}
const MENU_WIDTH = 320;
const MENU_HEIGHT = 300;
const MENU_EDGE = 8;
