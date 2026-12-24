import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { onSideRequest, togglePageSide, usePageSide, useSideShown } from "../src/shell/side";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
/** a window as wide as said, telling who listens when it changes */
function windowWidth(wide: boolean) {
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (q: string) => ({
    get matches() { return q === "(min-width: 1024px)" && wide; },
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  }));
  return (now: boolean) => act(() => { wide = now; for (const l of listeners) l(); });
}

function Page() {
  const side = usePageSide();
  return (
    <div data-testid="page" className={side.className}>
      <button type="button" onClick={side.toggle}>側欄</button>
      <button type="button" onClick={side.close}>用了</button>
    </div>
  );
}
function Ribbon() {
  const shown = useSideShown();
  return <output data-testid="ribbon">{String(shown)}</output>;
}
const classes = () => screen.getByTestId("page").className;
const ribbonSays = () => screen.getByTestId("ribbon").textContent;

describe("the page's side column", () => {
  it("is nobody's to show or hide on a page without one", () => {
    expect(togglePageSide()).toBe(false);
  });

  it("tells the page whether the screen is wide", () => {
    const asked: boolean[] = [];
    const release = onSideRequest((w) => asked.push(w));
    windowWidth(true);
    expect(togglePageSide()).toBe(true);
    windowWidth(false);
    togglePageSide();
    release();
    expect(togglePageSide()).toBe(false);
    expect(asked).toEqual([true, false]);
  });

  it("hides beside a wide page and comes back, telling the ribbon", () => {
    windowWidth(true);
    render(<><Page /><Ribbon /></>);
    expect(classes()).toBe("has-side");
    expect(ribbonSays()).toBe("true");
    act(() => { togglePageSide(); });
    expect(classes()).toBe("has-side side-hidden");
    expect(ribbonSays()).toBe("false");
    act(() => { togglePageSide(); });
    expect(classes()).toBe("has-side");
  });

  it("opens over a narrower page until closed, by Escape or by being used, the focus going in and back", () => {
    windowWidth(false);
    render(<><Page /><Ribbon /></>);
    expect(ribbonSays()).toBe("false");
    const opener = screen.getByRole("button", { name: "側欄" });
    opener.focus();
    act(() => opener.click());
    expect(classes()).toBe("has-side side-open");
    expect(ribbonSays()).toBe("true");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(classes()).toBe("has-side");
    expect(document.activeElement).toBe(opener);
    act(() => { togglePageSide(); });
    act(() => screen.getByRole("button", { name: "用了" }).click());
    expect(classes()).toBe("has-side");
  });

  it("stays open under a dialog's Escape, which is the dialog's", () => {
    windowWidth(false);
    render(<Page />);
    act(() => { togglePageSide(); });
    const escape = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    escape.preventDefault();
    act(() => { document.dispatchEvent(escape); });
    expect(classes()).toBe("has-side side-open");
  });

  it("closes when the window widens past it, so it does not come back by itself", () => {
    const widen = windowWidth(false);
    render(<><Page /><Ribbon /></>);
    act(() => { togglePageSide(); });
    widen(true);
    expect(classes()).toBe("has-side");
    expect(ribbonSays()).toBe("true");
    widen(false);
    expect(classes()).toBe("has-side");
  });

  it("is no page's once the page is gone", () => {
    windowWidth(true);
    const { unmount } = render(<Page />);
    render(<Ribbon />);
    expect(ribbonSays()).toBe("true");
    unmount();
    expect(ribbonSays()).toBe("null");
  });
});
