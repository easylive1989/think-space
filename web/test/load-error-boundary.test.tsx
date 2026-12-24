import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LoadErrorBoundary } from "../src/LoadErrorBoundary";

afterEach(cleanup);

function Broken(): never {
  throw new TypeError("Failed to fetch dynamically imported module");
}

describe("LoadErrorBoundary", () => {
  it("shows a way to reload instead of a blank page", () => {
    const reload = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<LoadErrorBoundary reload={reload}><Broken /></LoadErrorBoundary>);
    expect(screen.getByText("載入失敗，請檢查網路後重新載入")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("renders its children when nothing fails", () => {
    render(<LoadErrorBoundary><p>畫布</p></LoadErrorBoundary>);
    expect(screen.getByText("畫布")).toBeTruthy();
  });
});
