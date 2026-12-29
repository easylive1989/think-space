import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import { typeAhead } from "./early-keys";
import type { EditEnd } from "./NodeEditor";
import { useIdleLoad } from "./board-page";

/** the editor's code, once loaded (it is loaded while the page is idle, so the first key typed already has it) */
let editorModule: typeof import("./NodeEditor") | null = null;
const loadEditor = () => import("./NodeEditor").then((m) => { editorModule = m; return m; });

/** a node being typed in, on a mind map or a causal loop diagram */
export interface Editing<N, C> {
  id: string;
  select: "all" | "end";
  /** what made the node for this edit (it goes again if nothing is typed) */
  created: C[];
  /** the node as it was when the edit started */
  start: N;
  /** the words to start from, when they are not the node's (a key typed before the editor's code was there) */
  text?: string;
  nonce: number;
}

export interface NodeEditingOptions<N, C> {
  owner: boolean;
  spaceId: string;
  /** the editor's class, and that of the words in its place until its code has come */
  editorClass: string;
  wordsClass: string;
  /** the node as it is now; null: gone, or nothing to type in */
  node(id: string): N | null;
  onStart(id: string): void;
  /** the words so far, put in the board (no step of 復原 of their own) */
  write(id: string, text: string): void;
  /** the edit is over: the words kept or taken back, and recorded; returns how it ended for what comes after */
  settle(edit: Editing<N, C>, how: EditEnd, text: string): EditEnd;
  /** after it, whatever it did: saving goes on, the keyboard goes back, Tab makes the next node */
  after(id: string, how: EditEnd): void;
}

export function useNodeEditing<N extends { text: string }, C>(opts: NodeEditingOptions<N, C>) {
  const o = useRef(opts);
  o.current = opts;
  const [editing, setEditing] = useState<Editing<N, C> | null>(null);
  const now = useRef<Editing<N, C> | null>(null);
  now.current = editing;
  const [ready, setReady] = useState(!!editorModule);
  const load = () => void loadEditor().then(() => setReady(true), () => {});
  // loaded while nothing else is going on
  useIdleLoad(opts.owner, !!editorModule, load);
  /** reads the words being typed (null when nothing is) */
  const read = useRef<() => string | null>(() => null);

  const start = (id: string, select: "all" | "end", created: C[] = [], text?: string) => {
    const node = o.current.node(id);
    if (!node) return;
    setEditing({ id, select, created, start: node, text, nonce: Date.now() });
    o.current.onStart(id);
    if (!editorModule) load();
  };
  const onSync = useCallback((text: string) => { if (now.current) o.current.write(now.current.id, text); }, []);
  const end = useCallback((how: EditEnd, text: string) => {
    const e = now.current;
    if (!e) return;
    now.current = null;
    read.current = () => null;
    setEditing(null);
    o.current.after(e.id, o.current.settle(e, how, text));
  }, []);

  /** the board's keys while a node is typed in: true when one is (once it is there the editor has the keyboard: this is only while its code is on the way) */
  const takesKey = (e: KeyboardEvent): boolean => {
    if (!now.current) return false;
    if (!ready) { now.current = typeAhead(now.current, e); setEditing(now.current); }
    return true;
  };

  const Editor = ready ? editorModule?.default : undefined;
  const element = editing && (Editor ? (
    <Editor key={`${editing.id}:${editing.nonce}`} className={opts.editorClass} initialText={editing.text ?? editing.start.text}
      select={editing.text === undefined ? editing.select : "end"} spaceId={opts.spaceId} onSync={onSync} onEnd={end}
      onText={(r) => { read.current = r; }} />
  ) : <span className={opts.wordsClass}>{editing.text ?? editing.start.text}</span>);

  return {
    /** the node being typed in, as drawn; `now()` as it is this moment */
    editing, element, start, takesKey,
    now: () => now.current,
    /** a key that types may open the editor in its own keydown */
    loaded: () => !!editorModule,
    /** what is being typed put in the board, the editor left open */
    sync() {
      const text = read.current();
      if (text !== null) onSync(text);
    },
    /** ended with the words as they are (the page is left, or a message about the board leaves) */
    finish() {
      const e = now.current;
      if (e) end("outside", read.current() ?? e.text ?? e.start.text);
    },
  };
}
