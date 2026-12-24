import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, act } from "@testing-library/react";
import { createSharedCards } from "../src/canvas/shared-cards";
import { SharedBadge } from "../src/canvas/SharedBadge";

afterEach(() => cleanup());

const B = { id: "b", spaceId: "s2", spaceName: "書 B" };
const C = { id: "c", spaceId: "s3", spaceName: "書 C" };

describe("SharedBadge", () => {
  it("says how many spaces a card is in, and opens where else it is", () => {
    const store = createSharedCards({ a: [B, C] });
    const onOpen = vi.fn();
    render(<SharedBadge id="a" store={store} onOpen={onOpen} />);
    const badge = screen.getByRole("button", { name: "這張卡在 3 個白板" });
    expect(badge.textContent).toBe("共 3 個白板");
    fireEvent.click(badge);
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("shows nothing for a card in one space, and follows changes", () => {
    const store = createSharedCards({});
    render(<SharedBadge id="a" store={store} onOpen={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
    act(() => store.set("a", [B]));
    expect(screen.getByRole("button").textContent).toBe("共 2 個白板");
    act(() => store.set("a", undefined));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the canvas from taking its clicks", () => {
    const store = createSharedCards({ a: [B] });
    const canvas = vi.fn();
    render(<div onPointerDown={canvas}><SharedBadge id="a" store={store} onOpen={() => {}} /></div>);
    fireEvent.pointerDown(screen.getByRole("button"));
    expect(canvas).not.toHaveBeenCalled();
  });
});
