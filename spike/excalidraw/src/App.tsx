import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Excalidraw, CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { NonDeleted, ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types";
import { makeFixture, CARD_LINK_PREFIX, type CardData } from "./fixture";
import { CardView } from "./CardView";
import { runPanBenchmark, runZoomBenchmark, keyLatencyStats, type FpsResult } from "./perf";

// tiny external store so cards can subscribe to "which card is being edited"
// without changing the renderEmbeddable callback identity
let editingId: string | null = null;
const listeners = new Set<() => void>();
const editingStore = {
  get: () => editingId,
  set: (id: string | null) => { editingId = id; listeners.forEach((l) => l()); },
  subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); },
};

const params = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(params.get(k) ?? d);

declare global {
  interface Window { __t0: number; __results: Record<string, unknown> }
}
window.__results = {};

function Card(props: { el: NonDeleted<ExcalidrawEmbeddableElement>; api: () => ExcalidrawImperativeAPI | null }) {
  const current = useSyncExternalStore(editingStore.subscribe, editingStore.get);
  const { el, api } = props;
  const onStartEdit = useCallback((id: string) => editingStore.set(id), []);
  const onCommit = useCallback((id: string, html: string) => {
    const a = api();
    if (!a) return;
    a.updateScene({
      elements: a.getSceneElementsIncludingDeleted().map((e) =>
        e.id === id ? newElementWith(e, { customData: { ...e.customData, html } }) : e),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    editingStore.set(null);
  }, [api]);
  const onMention = useCallback((targetId: string) => {
    const a = api();
    const target = a?.getSceneElements().find((e) => e.id === targetId);
    if (a && target) a.scrollToContent(target, { fitToContent: true, animate: true });
  }, [api]);
  return (
    <CardView
      id={el.id}
      data={el.customData as CardData}
      editing={current === el.id}
      onStartEdit={onStartEdit}
      onCommit={onCommit}
      onMention={onMention}
    />
  );
}

export default function App() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const getApi = useCallback(() => apiRef.current, []);
  const [log, setLog] = useState<string>("");

  const initialData = useMemo(() => {
    const t = performance.now();
    const elements = makeFixture({
      stickies: num("stickies", 450), markdownCards: num("md", 50),
      frames: num("frames", 20), arrows: num("arrows", 100), freehand: num("free", 50),
    });
    window.__results.fixtureMs = Math.round(performance.now() - t);
    window.__results.elementCount = elements.length;
    return { elements, appState: { zoom: { value: 0.6 as never } } };
  }, []);

  const renderEmbeddable = useCallback(
    (el: NonDeleted<ExcalidrawEmbeddableElement>) =>
      el.link?.startsWith(CARD_LINK_PREFIX) ? <Card el={el} api={getApi} /> : null,
    [getApi],
  );

  const append = (label: string, r: unknown) => {
    window.__results[label] = r;
    setLog((s) => `${s}${label}: ${JSON.stringify(r)}\n`);
    console.table({ [label]: r });
  };

  const bench = async (label: string, fn: (a: ExcalidrawImperativeAPI) => Promise<FpsResult>) => {
    const a = apiRef.current;
    if (a) append(label, await fn(a));
  };

  // double-click on any card (active or not) goes straight to editing
  const onDoubleClickCapture = (e: React.MouseEvent) => {
    const a = apiRef.current;
    if (!a || (e.target as HTMLElement).closest(".ProseMirror")) return;
    const s = a.getAppState();
    const x = (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX;
    const y = (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY;
    const hit = [...a.getSceneElements()].reverse().find((el) =>
      el.type === "embeddable" && x >= el.x && x <= el.x + el.width && y >= el.y && y <= el.y + el.height);
    if (!hit) return;
    e.stopPropagation();
    a.updateScene({ appState: { activeEmbeddable: { element: hit as never, state: "active" }, selectedElementIds: { [hit.id]: true } } });
    editingStore.set(hit.id);
  };

  return (
    <div style={{ position: "fixed", inset: 0 }} onDoubleClickCapture={onDoubleClickCapture}>
      <Excalidraw
        initialData={initialData}
        excalidrawAPI={(api) => {
          apiRef.current = api;
          // hooks for the automated measurement script
          Object.assign(window, { __api: api, __startEdit: editingStore.set, __keyStats: keyLatencyStats });
          requestAnimationFrame(() => requestAnimationFrame(() => {
            window.__results.loadMs = Math.round(performance.now() - window.__t0);
            window.__results.sinceNavigationMs = Math.round(performance.now());
            setLog((s) => `${s}load: ${window.__results.loadMs}ms (since nav ${window.__results.sinceNavigationMs}ms)\n`);
          }));
        }}
        validateEmbeddable={(link) => link.startsWith(CARD_LINK_PREFIX)}
        renderEmbeddable={renderEmbeddable}
      />
      <div className="perf-panel">
        <div>
          <button onClick={() => bench("pan", (a) => runPanBenchmark(a, 3000))}>平移測試</button>
          <button onClick={() => bench("zoom", (a) => runZoomBenchmark(a, 3000))}>縮放測試</button>
          <button onClick={() => bench("overviewPan", async (a) => {
            a.scrollToContent(undefined, { fitToContent: true });
            await new Promise((r) => setTimeout(r, 500));
            return runPanBenchmark(a, 3000);
          })}>全景縮放測試</button>
          <button onClick={() => append("typing", keyLatencyStats())}>打字延遲</button>
        </div>
        {log}
      </div>
    </div>
  );
}
