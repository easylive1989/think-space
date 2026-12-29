import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { mentionSuggest } from "../cards/mention-suggest";
import { docToNode, nodeExtensions, nodeToDoc } from "./node-doc";
import { isImeKey } from "../ui/ime";

/** how editing a node ended: Enter, Tab (and a child next), Escape, or a press somewhere else */
export type EditEnd = "commit" | "tab" | "cancel" | "outside";

/** what the page's tests drive the editor with */
declare global { interface Window { __mindEditor?: Editor } }

/**
 * A diagram node's words being typed (a mind map's, a loop diagram's): lines and mentions (`[[` opens the same menu as a
 * card's). Mounted in place of the node's words, focused at once (in the same keydown that started it: the key typed
 * lands here), the words selected (`select: "all"`: what is typed replaces them) or the caret at their end. Loaded
 * only once someone edits.
 */
export default function NodeEditor(props: {
  /** the diagram's own class for it (its look) */
  className: string;
  initialText: string;
  select: "all" | "end";
  spaceId: string;
  /** the words so far, now and then while typing (saved as they go) */
  onSync(text: string): void;
  onEnd(how: EditEnd, text: string): void;
  /** hands over a way to read the words as they are now (the page saves them when it is closed mid-edit) */
  onText?(read: () => string): void;
}) {
  // made once, so a render does not re-apply them to ProseMirror mid-word in an input method (注音, 拼音)
  const [options] = useState(() => ({
    extensions: [...nodeExtensions(), mentionSuggest({ spaceId: props.spaceId })],
    content: nodeToDoc(props.initialText),
    immediatelyRender: true,
  }));
  const editor = useEditor(options);
  const wrap = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const ended = useRef(false);
  /** as the editor first wrote the words: opening a node and leaving it never stores a change */
  const opened = useRef<string | null>(null);
  const read = () => {
    if (!editor) return props.initialText;
    const now = docToNode(editor.state.doc);
    return now === opened.current ? latest.current.initialText : now;
  };
  const readRef = useRef(read);
  readRef.current = read;
  const end = (how: EditEnd) => {
    if (ended.current) return;
    ended.current = true;
    latest.current.onEnd(how, read());
  };
  const endRef = useRef(end);
  endRef.current = end;

  // in the same task as the mount: the key that started editing is typed here, not lost
  useLayoutEffect(() => {
    if (!editor) return;
    opened.current = docToNode(editor.state.doc);
    if (latest.current.select === "all") editor.commands.selectAll();
    else editor.commands.setTextSelection(editor.state.doc.content.size);
    editor.view.focus();
    window.__mindEditor = editor;
    latest.current.onText?.(() => readRef.current());
    return () => { if (window.__mindEditor === editor) delete window.__mindEditor; };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { if (!ended.current) latest.current.onSync(read()); }, 400);
    };
    editor.on("update", update);
    const away = (e: PointerEvent) => {
      const target = e.target as Element;
      // the mention menu lives in document.body but belongs to the editor
      if (target.closest?.(".mention-menu")) return;
      if (wrap.current && !wrap.current.contains(target)) endRef.current("outside");
    };
    window.addEventListener("pointerdown", away, true);
    return () => {
      editor.off("update", update);
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", away, true);
    };
  }, [editor]);

  // the editor ends with the page that has it (leaving the diagram): what was typed is kept
  useEffect(() => () => endRef.current("outside"), []);

  /** read before ProseMirror sees the key: whether the mention menu was open (it takes Enter and Escape then) */
  const onKeyDownCapture = (e: KeyboardEvent) => {
    const menuOpen = !!document.querySelector(".mention-menu");
    // an input method's Enter picks a word; it does not end the edit
    const composing = isImeKey(e);
    if (menuOpen || composing) return;
    const how: EditEnd | null = e.key === "Enter" && !e.shiftKey ? "commit" : e.key === "Tab" ? "tab" : e.key === "Escape" ? "cancel" : null;
    if (!how) return;
    e.preventDefault();
    e.stopPropagation();
    end(how);
  };

  return (
    <div ref={wrap} className={`node-editor ${props.className}`} onKeyDownCapture={onKeyDownCapture}
      // the diagram's own keys (arrows, Delete, Tab) are not for it while typing
      onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <EditorContent editor={editor} />
    </div>
  );
}
