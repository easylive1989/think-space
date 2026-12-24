import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PageCardView } from "../src/canvas/PageCardView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const answering = (status: number) => vi.fn(async () => new Response(null, { status }));

describe("PageCardView", () => {
  it("frames nothing until started: its cover or an icon, its name, a start button and a link to open it alone", () => {
    const { container } = render(<PageCardView page="pg1" title="火箭引擎" cover={"C".repeat(22)} />);
    expect(container.querySelector("iframe")).toBeNull();
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(`/api/files/${"C".repeat(22)}/thumb`);
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(screen.getByText("火箭引擎")).toBeTruthy();
    expect(screen.getByRole("button", { name: "開始" })).toBeTruthy();
    const open = screen.getByRole("link", { name: "開新分頁" });
    expect(open.getAttribute("href")).toBe("/api/pages/pg1");
    expect(open.getAttribute("rel")).toContain("noopener");
  });

  it("frames the page sandboxed when started: its scripts run, but never as the site", async () => {
    vi.stubGlobal("fetch", answering(200));
    const { container } = render(<PageCardView page="pg1" title="火箭引擎" />);
    fireEvent.click(screen.getByRole("button", { name: "開始" }));
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe("/api/pages/pg1");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    fireEvent.click(screen.getByRole("button", { name: "收起" }));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("says when the page cannot be found, the same for one gone or not to be seen", async () => {
    vi.stubGlobal("fetch", answering(404));
    const { container } = render(<PageCardView page="pg1" title="火箭引擎" />);
    fireEvent.click(screen.getByRole("button", { name: "開始" }));
    await waitFor(() => expect(screen.getByText("找不到這個互動頁")).toBeTruthy());
    expect(container.querySelector("iframe")).toBeNull();
  });
});
