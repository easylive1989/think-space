import { useEffect, useRef } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { recordKeyLatency } from "./perf";

interface Props {
  initialHtml: string;
  onCommit: (html: string) => void;
}

export function CardEditor({ initialHtml, onCommit }: Props) {
  const editor = useEditor({ extensions: [StarterKit], content: initialHtml, autofocus: "end" });
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  // commit when the user clicks anywhere outside the card being edited
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node) && editor) {
        commitRef.current(editor.getHTML());
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [editor]);

  return (
    <div
      ref={wrapRef}
      style={{ height: "100%" }}
      // keep Excalidraw shortcuts (Delete removes element, letters switch tools) away from the editor
      onKeyDown={(e) => { e.stopPropagation(); recordKeyLatency(e.timeStamp); }}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <EditorContent editor={editor} style={{ height: "100%" }} />
    </div>
  );
}
