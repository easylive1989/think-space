import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { leaving } from "../src/ui/leaving";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  // (the picture of what is gone is drawn in the next frame: not here)
  vi.stubGlobal("requestAnimationFrame", () => 0);
  Element.prototype.animate = (() => ({})) as never;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, left: 0, width: 200, height: 100 } as DOMRect);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (Element.prototype as { animate?: unknown }).animate; });

const Page = ({ open }: { open: boolean }) => <main><p>書架</p>{open && <div ref={leaving} className="modal"><input type="file" aria-label="檔案" /><input aria-label="書名" /></div>}</main>;

it("a dialog with a file chosen goes away, and the page stays", () => {
  const { rerender } = render(<Page open />);
  // as a browser has it once a file is chosen: it reads as a path, and takes no other
  Object.defineProperty(screen.getByLabelText("檔案"), "value", { get: () => "C:\\fakepath\\book.pdf" });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  rerender(<Page open={false} />);
  expect(screen.getByText("書架")).toBeTruthy();
  expect(logged).not.toHaveBeenCalled();
});
