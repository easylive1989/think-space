import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Menu } from "../src/ui/Menu";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const rect = (r: { top: number; left: number; width: number; height: number }) =>
  ({ ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON: () => ({}) }) as DOMRect;

describe("Menu", () => {
  it("opens its list under its button, in the box it is in", () => {
    render(<Menu label="更多" items={[{ label: "編輯", run: () => {} }]}>⋯</Menu>);
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(screen.getByRole("menu").style.position).toBe("");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "編輯" }));
  });

  it("floats its list over the page when asked, by its button, and up when there is no room below", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(600);
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(800);
    const run = vi.fn();
    render(
      <div className="list"><Menu floating label="更多" items={[{ label: "編輯", run }, { label: "刪除", run: () => {} }]}>⋯</Menu></div>,
    );
    const button = screen.getByRole("button", { name: "更多" });
    let at = rect({ top: 100, left: 600, width: 32, height: 32 });
    vi.spyOn(button, "getBoundingClientRect").mockImplementation(() => at);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.click(button);
    const list = screen.getByRole("menu");
    // under the button, its right edge at the button's
    expect([list.style.position, list.style.top, list.style.left]).toEqual(["fixed", "134px", "512px"]);
    // focused where it is, without scrolling what it is in
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    fireEvent.click(screen.getByRole("menuitem", { name: "編輯" }));
    expect(run).toHaveBeenCalled();

    // near the bottom of the window: above the button
    at = rect({ top: 540, left: 600, width: 32, height: 32 });
    fireEvent.click(button);
    expect(screen.getByRole("menu").style.top).toBe(`${540 - 2 - 80}px`);
    // what it is in scrolls a little (the page settling, scroll anchoring): it follows the button
    at = rect({ top: 500, left: 600, width: 32, height: 32 });
    act(() => { document.querySelector(".list")!.dispatchEvent(new Event("scroll")); });
    expect(screen.getByRole("menu").style.top).toBe(`${500 - 2 - 80}px`);
    // the window is resized (its target is the window, not a node): it follows the button there too
    at = rect({ top: 480, left: 400, width: 32, height: 32 });
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect([screen.getByRole("menu").style.top, screen.getByRole("menu").style.left]).toEqual([`${480 - 2 - 80}px`, "312px"]);
    // and when the button has scrolled off the screen, it closes, as it would be left behind
    at = rect({ top: -60, left: 600, width: 32, height: 32 });
    act(() => { document.querySelector(".list")!.dispatchEvent(new Event("scroll")); });
    expect(screen.queryByRole("menu")).toBeNull();
  });
  it("draws a line above a group of its own, and above a danger item after others (2026-12-10, the UI review)", () => {
    render(<Menu label="更多" items={[{ label: "編輯", run: () => {} }, { label: "複製", divided: true, run: () => {} }, { label: "刪除", danger: true, run: () => {} }]}>⋯</Menu>);
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    const cls = (name: string) => screen.getByRole("menuitem", { name }).className;
    expect(cls("編輯")).toBe("");
    expect(cls("複製")).toBe("divided");
    expect(cls("刪除")).toBe("danger divided");
  });
});
