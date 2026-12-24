import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Loading } from "../src/ui/Loading";

afterEach(cleanup);

describe("Loading", () => {
  it("says 載入中 once to a screen reader, under the drawn sticky note", () => {
    render(<Loading />);
    const status = screen.getByRole("status");
    expect(status.className).toBe("loading loading-page");
    expect(status.textContent).toContain("載入中…");
    expect(status.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(status.querySelector(".loading-label")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("the small one has no label beside the note and keeps the classes it's given", () => {
    render(<Loading size="sm" className="book-message" />);
    const status = screen.getByRole("status");
    expect(status.className).toBe("loading loading-sm book-message");
    expect(status.querySelector(".loading-label")).toBeNull();
    expect(screen.getByText("載入中…")).toBeTruthy();
  });
});
