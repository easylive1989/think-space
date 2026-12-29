import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { CARD_TITLE_MAX, cleanCardTitle } from "@think/shared";
import { t } from "../i18n";
import { docToSticky, stickyExtensions, stickyToDoc } from "./sticky-doc";
import { mentionSuggest } from "./mention-suggest";
import { editingCard } from "./card-store";
import { escapeCommits, keyboardIsolation, useCommitOutside, useUnchangedAsIs } from "./use-commit-outside";
import { TextColorBar } from "./TextColorBar";
import { isImeKey } from "../ui/ime";

/** ms of typing before the words so far go to the board, and so to the server */
const SYNC_MS = 1500;

/** what a sticky note's editor gives back: its text, and its title ("" for none) */
export interface StickyValue { text: string; title: string }

/**
 * plain text with lines, mentions and colored words; a TipTap editor so colors show while typing. With
 * `initialTitle` given (on a canvas), a line above it for the note's title (便利貼的標題): plain text, one line;
 * Enter or ↓ there goes on to the text, ↑ at the very start of the text comes back up.
 */
export function StickyEditor(props: {
  initialText: string;
  /** the note's title; undefined: no title line (the card wall edits it in a field of its own) */
  initialTitle?: string;
  /** the space being edited, so the mention menu lists its cards first */
  spaceId: string;
  onCommit: (value: StickyValue) => void;
  /** the words so far, now and then while typing, and when the tab is hidden (saved as they go) */
  onSync?: (value: StickyValue) => void;
  /**
   * every edit of the text, as it is now: for a form that saves the editor later (the card wall's dialog), where a
   * click out of it (its title field) does not end the editing as on a canvas
   */
  onChange?: (value: StickyValue) => void;
  /** hands out the editor instance, e.g. to drive it from tests */
  onEditor?: (editor: Editor) => void;
}) {
  // made once, so a render (another card changing, the space saving) does not re-apply them to ProseMirror mid-typing,
  // which can end a word being picked in an input method (注音, 拼音)
  const [options] = useState(() => ({
    extensions: [...stickyExtensions(), mentionSuggest({ spaceId: props.spaceId })],
    content: stickyToDoc(props.initialText),
    autofocus: "end" as const,
  }));
  const editor = useEditor(options);
  const wrap = useRef<HTMLDivElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const withTitle = props.initialTitle !== undefined;
  const initialTitle = props.initialTitle ?? "";
  const readText = useUnchangedAsIs(props.initialText, editor, (e) => docToSticky(e.state.doc));
  const read = (): StickyValue => {
    const typed = titleInput.current?.value;
    // a title left as it was stays exactly so (not cleaned into a change)
    const title = typed === undefined || typed === initialTitle ? initialTitle : cleanCardTitle(typed);
    return { text: readText(), title };
  };
  const commit = useCommitOutside(wrap, read, props.onCommit, props.onSync);
  const latestRead = useRef({ read, onChange: props.onChange, synced: !!props.onSync });
  latestRead.current = { read, onChange: props.onChange, synced: !!props.onSync };
  const onTyped = useRef(() => {});
  const composingTitle = useRef(false);
  useEffect(() => {
    if (!editor) return;
    let timer: number | undefined;
    const sync = () => {
      timer = undefined;
      // not in the middle of a word being picked in an input method
      if (editor.view.composing || composingTitle.current) { timer = window.setTimeout(sync, SYNC_MS); return; }
      editingCard.syncActive();
    };
    const changed = () => {
      latestRead.current.onChange?.(latestRead.current.read());
      if (latestRead.current.synced) timer ??= window.setTimeout(sync, SYNC_MS);
    };
    onTyped.current = changed;
    editor.on("update", changed);
    return () => { editor.off("update", changed); window.clearTimeout(timer); };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    props.onEditor?.(editor);
    // Excalidraw keeps focus on its container after the double click; take it back once it has settled
    const frame = requestAnimationFrame(() => editor.commands.focus("end"));
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  const onTitleKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e)) return;
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      editor?.commands.focus("start");
    }
  };
  // ↑ at the very start of the text goes up to the title
  const onBodyKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!withTitle || !editor || e.key !== "ArrowUp" || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    const { from, empty } = editor.state.selection;
    if (!empty || from > 1) return;
    e.preventDefault();
    const input = titleInput.current!;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  };

  const escape = escapeCommits(commit);
  return (
    <div ref={wrap} className={`card-editor${withTitle ? " titled" : ""}`} {...keyboardIsolation} {...escape}>
      {withTitle && (
        <input ref={titleInput} className="card-title-input" defaultValue={initialTitle} maxLength={CARD_TITLE_MAX}
          placeholder={t("cards.stickyTitlePlaceholder")} aria-label={t("cards.stickyTitle")} onKeyDown={onTitleKey} onInput={() => onTyped.current()}
          onCompositionStart={() => { composingTitle.current = true; }} onCompositionEnd={() => { composingTitle.current = false; }} />
      )}
      <div className="card-editor-body" onKeyDownCapture={onBodyKey}>
        <EditorContent editor={editor} />
      </div>
      {editor && <TextColorBar editor={editor} anchor={wrap} />}
    </div>
  );
}
