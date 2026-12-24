import { useEffect } from "react";

/** Safari on iOS and iPadOS, the browser that zooms in on a focused field (others honour maximum-scale against pinches) */
const zoomsOnFocus = () => typeof CSS !== "undefined" && CSS.supports?.("-webkit-touch-callout", "none") === true;

/**
 * iOS zooms the page in on a field whose text is under 16px as it is focused, and leaves it zoomed in: every page then
 * scrolls sideways and the tab bar slips under Safari's toolbar. The fields are 16px on a touch screen (styles.css),
 * but a canvas's cards keep their own sizes (14px by default), so while a canvas is shown on iOS the page may not zoom
 * past its scale. A pinch still zooms there (iOS lets it), and the canvas zooms itself anyway.
 */
export function useNoFocusZoom() {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta || !zoomsOnFocus() || meta.content.includes("maximum-scale")) return;
    const was = meta.content;
    meta.content = `${was}, maximum-scale=1`;
    return () => { meta.content = was; };
  }, []);
}
