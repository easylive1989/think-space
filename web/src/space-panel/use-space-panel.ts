import { useCallback, useRef, useState } from "react";
import { DEFAULT_HIGHLIGHT_COLOR, type HighlightColor, type HighlightItem } from "@think/shared";
import type { PanelBoardControl } from "./board-panel";
import { deviceStorage } from "../ui/device-storage";
import { useMedia } from "../ui/use-media";
import { readLastOpened, readPanel, readPanelWidth, saveLastOpened, savePanel, savePanelWidth, type PanelState } from "./panel-state";

/** where the panel can be beside what is read: the reading area's three columns' width; no phone has it */
const PANEL_SCREEN = "(min-width: 1101px)";

const tabStorage = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** words sent to a space: a highlight drawn, or how to make one of the selected text */
export type Quoted = HighlightItem | ((color: HighlightColor) => Promise<HighlightItem>);

/** what a reader (an article, a book) needs of the panel beside it */
export interface SpacePanelHandle {
  /** the screen is wide enough for it (its button is shown) */
  available: boolean;
  /** open, and shown (it stays open, unseen, while the window is too narrow) */
  open: boolean;
  spaceId: string | null;
  /** an article shown in it (only read there), instead of a board */
  articleId?: string;
  focus?: string;
  width: number;
  toggle(): void;
  close(): void;
  pick(spaceId: string | null, focus?: string): void;
  /** an article shown in it */
  pickArticle(articleId: string): void;
  setWidth(width: number, done: boolean): void;
  control: React.MutableRefObject<PanelBoardControl | null>;
  /**
   * what the panel can put words into now, for the highlight menu's 放進白板 or 放進文章: a space's canvas that holds
   * highlights, drawn; a markdown article read there (not while it is edited); else null
   */
  panelTakes(): "board" | "article" | null;
  /**
   * 放進白板 or 放進文章: the highlight (made, when it is not yet, in the default colour) goes into what the panel shows at
   * once, with no dialog; null when the panel cannot take it (see panelTakes). Rejects when the highlight cannot be made
   * or put there.
   */
  sendToPanel(quoted: Quoted): Promise<HighlightItem | null> | null;
}

/** the panel's state, kept for this tab (panel-state.ts); key: kept apart from the reading area's (問 AI) */
export function useSpacePanel(opts: { key?: string } = {}): SpacePanelHandle {
  const available = useMedia(PANEL_SCREEN, true);
  const [state, setState] = useState<PanelState>(() => readPanel(tabStorage(), opts.key));
  const [focus, setFocus] = useState<string | undefined>();
  const [width, setWidthState] = useState(() => readPanelWidth(deviceStorage()));
  const control = useRef<PanelBoardControl | null>(null);
  const change = useCallback((next: PanelState) => {
    setState(next);
    savePanel(tabStorage(), next, opts.key);
  }, [opts.key]);
  /** the open canvas may be left (it asks about changes refused); at once when none is open */
  const leaving = useCallback((then: () => void) => {
    const canvas = control.current;
    if (!canvas) { then(); return; }
    void canvas.mayLeave().then((ok) => { if (ok) then(); });
  }, []);
  const pick = useCallback((spaceId: string | null, at?: string) => leaving(() => {
    setFocus(at);
    if (spaceId) saveLastOpened(deviceStorage(), { spaceId });
    change({ open: true, spaceId });
  }), [change, leaving]);
  const pickArticle = useCallback((articleId: string) => leaving(() => {
    setFocus(undefined);
    saveLastOpened(deviceStorage(), { articleId });
    change({ open: true, spaceId: null, articleId });
  }), [change, leaving]);
  const close = useCallback(() => leaving(() => { setFocus(undefined); change({ open: false, spaceId: null }); }), [change, leaving]);
  const open = state.open && available;
  /** how to put a highlight into what the panel shows: a board that holds highlights (not a mind map) or a markdown
   * article, once drawn; none when there is neither */
  const placer = (): { takes: "board" | "article"; put(item: HighlightItem): Promise<boolean> } | undefined => {
    const shown = open ? control.current : null;
    if (!shown?.ready()) return undefined;
    if (shown.placeHighlight) return { takes: "board", put: shown.placeHighlight.bind(shown) };
    if (shown.putInArticle) return { takes: "article", put: shown.putInArticle.bind(shown) };
    return undefined;
  };
  return {
    available,
    open,
    spaceId: state.spaceId,
    ...(state.articleId ? { articleId: state.articleId } : {}),
    ...(focus ? { focus } : {}),
    width,
    // opened at what was last opened in it (a board or an article), on this device
    toggle: () => (state.open ? close() : change({ open: true, ...readLastOpened(deviceStorage()) })),
    close,
    pick,
    pickArticle,
    setWidth: (w, done) => {
      setWidthState(w);
      if (done) savePanelWidth(deviceStorage(), w);
    },
    control,
    panelTakes: () => placer()?.takes ?? null,
    sendToPanel: (quoted) => {
      const place = placer();
      if (!place) return null;
      return (async () => {
        const item = typeof quoted === "function" ? await quoted(DEFAULT_HIGHLIGHT_COLOR) : quoted;
        return (await place.put(item)) ? item : null;
      })();
    },
  };
}
