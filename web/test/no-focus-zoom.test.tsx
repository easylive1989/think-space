import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { useNoFocusZoom } from "../src/ui/no-focus-zoom";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Canvas() {
  useNoFocusZoom();
  return null;
}
const viewport = (content: string) => {
  document.head.innerHTML = `<meta name="viewport" content="${content}">`;
  return document.querySelector('meta[name="viewport"]')!;
};
const ios = (yes: boolean) => vi.stubGlobal("CSS", { supports: (p: string, v: string) => yes && p === "-webkit-touch-callout" && v === "none" });

describe("useNoFocusZoom", () => {
  it("on iOS keeps the page from zooming past its scale while shown (a card's small text), and gives it back after", () => {
    ios(true);
    const meta = viewport("width=device-width, initial-scale=1.0");
    const { unmount } = render(<Canvas />);
    expect(meta.getAttribute("content")).toBe("width=device-width, initial-scale=1.0, maximum-scale=1");
    unmount();
    expect(meta.getAttribute("content")).toBe("width=device-width, initial-scale=1.0");
  });

  it("leaves other browsers alone, which would stop a pinch instead", () => {
    ios(false);
    const meta = viewport("width=device-width, initial-scale=1.0");
    render(<Canvas />);
    expect(meta.getAttribute("content")).toBe("width=device-width, initial-scale=1.0");
  });

  it("adds no second maximum-scale", () => {
    ios(true);
    const meta = viewport("width=device-width, maximum-scale=2");
    render(<Canvas />);
    expect(meta.getAttribute("content")).toBe("width=device-width, maximum-scale=2");
  });
});
