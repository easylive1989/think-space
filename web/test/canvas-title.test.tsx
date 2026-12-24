import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CanvasTitle } from "../src/canvas/CanvasTitle";

afterEach(cleanup);

const owner = (props: Partial<Parameters<typeof CanvasTitle>[0]> = {}) => {
  const handlers = { onEdit: vi.fn(), onCopyLink: vi.fn(), onShowAll: vi.fn() };
  render(<CanvasTitle spaceName="原子習慣" groupName="習慣" {...handlers} {...props} />);
  return handlers;
};
const menuButton = () => screen.getByRole("button", { name: /原子習慣/ });

describe("CanvasTitle for the owner", () => {
  it("shows the group, then the space, as a button for the space's menu", () => {
    owner();
    const title = menuButton();
    expect(title.textContent).toContain("習慣");
    expect(title.querySelector(".space-name")?.textContent).toBe("原子習慣");
    expect(title.getAttribute("aria-haspopup")).toBe("menu");
    expect(title.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("leaves the group out when the space is in none", () => {
    owner({ groupName: undefined });
    expect(menuButton().textContent).not.toContain("›");
  });

  it("opens a menu to edit the space, copy its link and show all of it; each closes the menu", () => {
    const h = owner();
    const items = () => screen.getAllByRole("menuitem").map((i) => i.textContent);
    fireEvent.click(menuButton());
    expect(menuButton().getAttribute("aria-expanded")).toBe("true");
    expect(items()).toEqual(["編輯白板…", "複製連結", "顯示全部"]);
    fireEvent.click(menuButton());
    expect(screen.queryByRole("menu")).toBeNull();
    for (const [name, fn] of [["編輯白板…", h.onEdit], ["複製連結", h.onCopyLink], ["顯示全部", h.onShowAll]] as const) {
      fireEvent.click(menuButton());
      fireEvent.click(screen.getByRole("menuitem", { name }));
      expect(fn).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("menu")).toBeNull();
    }
  });

  it("closes the menu on Escape and on a click elsewhere", () => {
    owner();
    fireEvent.click(menuButton());
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(menuButton());
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("moves through the items with the arrow keys, and keeps the keys from the canvas", () => {
    owner();
    const onDocumentKey = vi.fn();
    document.addEventListener("keydown", onDocumentKey);
    fireEvent.click(menuButton());
    const [edit, copy, all] = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(edit);
    fireEvent.keyDown(edit!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(copy);
    fireEvent.keyDown(copy!, { key: "ArrowUp" });
    fireEvent.keyDown(edit!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(all);
    // Excalidraw also listens for the arrow's release
    document.addEventListener("keyup", onDocumentKey);
    fireEvent.keyUp(all!, { key: "ArrowUp" });
    fireEvent.keyDown(all!, { key: "Escape" });
    expect(document.activeElement).toBe(menuButton());
    expect(onDocumentKey).not.toHaveBeenCalled();
    document.removeEventListener("keydown", onDocumentKey);
    document.removeEventListener("keyup", onDocumentKey);
  });

  it("closes when focus leaves it (Tab away, or into a web page on the canvas)", () => {
    render(<button>別處</button>);
    owner();
    fireEvent.click(menuButton());
    expect(screen.getByRole("menu", { name: "原子習慣" })).toBeTruthy();
    fireEvent.blur(screen.getAllByRole("menuitem")[0]!, { relatedTarget: screen.getAllByRole("menuitem")[1] });
    expect(screen.queryByRole("menu")).not.toBeNull();
    fireEvent.blur(screen.getAllByRole("menuitem")[1]!, { relatedTarget: screen.getByRole("button", { name: "別處" }) });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the full name on hover", () => {
    owner({ spaceName: "一本名字很長的書" });
    expect(screen.getByRole("button", { name: /一本名字很長的書/ }).getAttribute("title")).toBe("習慣 › 一本名字很長的書");
  });
});

describe("CanvasTitle for a visitor", () => {
  it("is the space's name and 顯示全部, nothing else", () => {
    const onShowAll = vi.fn();
    render(<CanvasTitle spaceName="原子習慣" onShowAll={onShowAll} />);
    expect(screen.getByText("原子習慣").tagName).toBe("STRONG");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["顯示全部"]);
    fireEvent.click(screen.getByRole("button", { name: "顯示全部" }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });
});
