import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

export interface FpsResult { avgFps: number; minFps: number; p95FrameMs: number; frames: number }

function summarize(intervals: number[]): FpsResult {
  const sorted = [...intervals].sort((a, b) => a - b);
  const total = intervals.reduce((a, b) => a + b, 0);
  const worst = sorted[sorted.length - 1] ?? 0;
  return {
    avgFps: Math.round((intervals.length / total) * 1000 * 10) / 10,
    minFps: Math.round((1000 / worst) * 10) / 10,
    p95FrameMs: Math.round((sorted[Math.floor(sorted.length * 0.95)] ?? 0) * 10) / 10,
    frames: intervals.length,
  };
}

function runFrames(durationMs: number, step: (progress: number) => void): Promise<FpsResult> {
  return new Promise((resolve) => {
    const intervals: number[] = [];
    let start = 0;
    let last = 0;
    const tick = (now: number) => {
      if (!start) { start = now; last = now; }
      else { intervals.push(now - last); last = now; }
      const p = (now - start) / durationMs;
      if (p >= 1) return resolve(summarize(intervals));
      step(p);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

export function runPanBenchmark(api: ExcalidrawImperativeAPI, durationMs: number) {
  const { scrollX, scrollY } = api.getAppState();
  return runFrames(durationMs, (p) => {
    // sweep diagonally and back so new cards keep entering the viewport
    const d = Math.sin(p * Math.PI) * 6000;
    api.updateScene({ appState: { scrollX: scrollX - d, scrollY: scrollY - d * 0.6 } });
  });
}

export function runZoomBenchmark(api: ExcalidrawImperativeAPI, durationMs: number) {
  const { zoom } = api.getAppState();
  const base = zoom.value;
  return runFrames(durationMs, (p) => {
    const value = base * (1 + 0.6 * Math.sin(p * Math.PI * 2));
    api.updateScene({ appState: { zoom: { value: value as never } } });
  });
}

// keydown timestamp -> next frame, approximates input-to-paint latency
const keyLatencies: number[] = [];
export function recordKeyLatency(eventTimeStamp: number) {
  requestAnimationFrame((now) => {
    keyLatencies.push(now - eventTimeStamp);
    if (keyLatencies.length > 50) keyLatencies.shift();
  });
}
export function keyLatencyStats() {
  if (!keyLatencies.length) return null;
  const avg = keyLatencies.reduce((a, b) => a + b, 0) / keyLatencies.length;
  return { avgMs: Math.round(avg * 10) / 10, maxMs: Math.round(Math.max(...keyLatencies) * 10) / 10, n: keyLatencies.length };
}
