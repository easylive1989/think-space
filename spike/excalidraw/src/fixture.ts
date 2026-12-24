import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

export type CardData =
  | { kind: "sticky"; text: string }
  | { kind: "markdown"; markdown: string };

export const CARD_LINK_PREFIX = "thinkspace://card/";

export interface FixtureOpts {
  stickies: number;
  markdownCards: number;
  frames: number;
  arrows: number;
  freehand: number;
}

// deterministic RNG so every run measures the same scene
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PHRASES = [
  "認知偏誤會讓我們高估自己的判斷", "系統一快速直覺，系統二緩慢理性", "定錨效應影響第一印象",
  "損失規避：失去的痛苦大於獲得的快樂", "可得性捷思讓近期事件顯得更常見", "框架效應改變選擇",
  "過度自信是專家最常見的錯誤", "回歸平均常被誤解為因果", "峰終定律決定我們的記憶",
  "沉沒成本不應影響未來決策",
];

function stickyText(rand: () => number) {
  const n = 1 + Math.floor(rand() * 3);
  return Array.from({ length: n }, () => PHRASES[Math.floor(rand() * PHRASES.length)]).join("，");
}

function markdownText(rand: () => number, mentionId: string) {
  const parts: string[] = ["# 第一章 筆記", ""];
  let len = 0;
  let section = 1;
  while (len < 2000) {
    if (rand() < 0.15) {
      parts.push(`## 小節 ${section++}`, "");
    }
    if (rand() < 0.3) {
      parts.push(`- ${PHRASES[Math.floor(rand() * PHRASES.length)]}`, `- **重點**：${PHRASES[Math.floor(rand() * PHRASES.length)]}`, "");
    } else {
      const para = Array.from({ length: 4 }, () => PHRASES[Math.floor(rand() * PHRASES.length)]).join("。") + "。";
      parts.push(para, "");
      len += para.length;
    }
  }
  parts.splice(3, 0, `延伸閱讀：[[${mentionId}|另一張卡片]]`, "");
  return parts.join("\n");
}

const COLS = 25;
const CELL_W = 600;
const CELL_H = 700;

export function makeFixture(opts: FixtureOpts): ExcalidrawElement[] {
  const rand = mulberry32(42);
  const total = opts.stickies + opts.markdownCards;
  const every = Math.max(1, Math.floor(total / Math.max(1, opts.markdownCards)));
  const cardIds: string[] = Array.from({ length: total }, (_, i) => `card-${i}`);

  // cards: built as rectangles first, then turned into embeddables
  let markdownLeft = opts.markdownCards;
  const cardSkeletons = cardIds.map((id, i) => {
    const isMarkdown = markdownLeft > 0 && i % every === 0;
    if (isMarkdown) markdownLeft--;
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    return {
      type: "rectangle" as const,
      id,
      x: col * CELL_W,
      y: row * CELL_H,
      width: isMarkdown ? 400 : 200,
      height: isMarkdown ? 500 : 200,
      backgroundColor: isMarkdown ? "#ffffff" : "#fff3a3",
      fillStyle: "solid" as const,
      strokeColor: "#bbbbbb",
      roundness: null,
      customData: (isMarkdown
        ? { kind: "markdown", markdown: markdownText(rand, cardIds[Math.floor(rand() * total)]!) }
        : { kind: "sticky", text: stickyText(rand) }) satisfies CardData,
    };
  });

  const arrowSkeletons = Array.from({ length: opts.arrows }, (_, i) => {
    // connect horizontal neighbours so arrows stay short and readable
    let a = Math.floor(rand() * (total - 1));
    if (a % COLS === COLS - 1) a--;
    const b = a + 1;
    const from = cardSkeletons[a]!;
    const to = cardSkeletons[b]!;
    const x = from.x + from.width + 8;
    const y = from.y + from.height / 2;
    const dx = to.x - 8 - x;
    const dy = to.y + to.height / 2 - y;
    return {
      type: "arrow" as const,
      id: `arrow-${i}`,
      x,
      y,
      width: Math.abs(dx),
      height: Math.abs(dy),
      points: [[0, 0], [dx, dy]],
      start: { id: cardIds[a]! },
      end: { id: cardIds[b]! },
    };
  });

  const lineSkeletons = Array.from({ length: opts.freehand }, (_, i) => {
    const ox = rand() * COLS * CELL_W;
    const oy = rand() * Math.ceil(total / COLS) * CELL_H;
    const points: [number, number][] = Array.from({ length: 50 }, (_, k) => [k * 4, Math.sin(k / 4) * 20 + rand() * 6]);
    return { type: "line" as const, id: `free-${i}`, x: ox, y: oy, points };
  });

  // frame f wraps the first 10 cards of row f; geometry set explicitly below because
  // the skeleton converter produced nested bounds when frames were built from children
  const frameOf = (i: number) => (i % COLS < 10 && Math.floor(i / COLS) < opts.frames ? `frame-${Math.floor(i / COLS)}` : null);
  const frameSkeletons = Array.from({ length: opts.frames }, (_, f) => ({
    type: "frame" as const, id: `frame-${f}`, name: `圖 ${f + 1}`, children: [] as string[],
    x: -40, y: f * CELL_H - 40, width: 10 * CELL_W - 200 + 80 + 200, height: CELL_H - 100,
  }));

  const converted = convertToExcalidrawElements(
    [...cardSkeletons, ...arrowSkeletons, ...lineSkeletons, ...frameSkeletons] as never,
    { regenerateIds: false },
  );

  const frameGeometry = new Map(frameSkeletons.map((f) => [f.id, f]));
  return converted.map((el) => {
    if (el.type === "frame") {
      const g = frameGeometry.get(el.id)!;
      return { ...el, x: g.x, y: g.y, width: g.width, height: g.height };
    }
    if (el.id.startsWith("card-")) {
      const i = Number(el.id.slice(5));
      return { ...el, type: "embeddable", link: CARD_LINK_PREFIX + el.id, frameId: frameOf(i) } as unknown as ExcalidrawElement;
    }
    if (el.id.startsWith("free-") && el.type === "line") {
      return {
        ...el, type: "freedraw", pressures: [], simulatePressure: true, lastCommittedPoint: null,
      } as unknown as ExcalidrawElement;
    }
    return el;
  });
}
