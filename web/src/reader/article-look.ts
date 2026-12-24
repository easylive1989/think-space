import { FONT_SIZES } from "../books/epub-look";

/** an article's text size, in percent of the reader's own (16px), kept on this device for every article */
const DEFAULT_ARTICLE_SIZE = 100;

const KEY = "think.articleFontSize";
/** AI 生成's conversation (the panel on articles and whiteboards), apart from the article's */
const AGENT_KEY = "think.agentFontSize";

/** a size kept on this device; what it cannot use is forgotten */
function readSize(storage: Pick<Storage, "getItem"> | null, key: string): number {
  try {
    const saved = Number(JSON.parse(storage?.getItem(key) ?? "null"));
    return FONT_SIZES.includes(saved) ? saved : DEFAULT_ARTICLE_SIZE;
  } catch {
    return DEFAULT_ARTICLE_SIZE;
  }
}

function saveSize(storage: Pick<Storage, "setItem"> | null, key: string, size: number): void {
  try {
    storage?.setItem(key, String(size));
  } catch {
    // a private window: kept for this visit only
  }
}

export const readArticleSize = (storage: Pick<Storage, "getItem"> | null) => readSize(storage, KEY);
export const saveArticleSize = (storage: Pick<Storage, "setItem"> | null, size: number) => saveSize(storage, KEY, size);
/** AI 生成's text size, in percent of the panel's own (13px) */
export const readAgentSize = (storage: Pick<Storage, "getItem"> | null) => readSize(storage, AGENT_KEY);
export const saveAgentSize = (storage: Pick<Storage, "setItem"> | null, size: number) => saveSize(storage, AGENT_KEY, size);
