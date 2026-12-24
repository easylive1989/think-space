import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EmbedView } from "../src/canvas/EmbedView";

afterEach(cleanup);

describe("EmbedView: YouTube", () => {
  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s";

  it("shows only a thumbnail until played, so a space with many videos opens fast", () => {
    const { container } = render(<EmbedView url={url} title="作者訪談" />);
    expect(container.querySelector("iframe")).toBeNull();
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(screen.getByText("作者訪談")).toBeTruthy();
  });

  it("plays in a privacy-enhanced player from the link's start time", () => {
    const { container } = render(<EmbedView url={url} title="" />);
    fireEvent.click(screen.getByRole("button", { name: "播放" }));
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&start=90");
    // YouTube refuses to play (error 153) without knowing the site it is on; the site's own policy sends none
    expect(frame.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
    expect(container.querySelector("img")).toBeNull();
  });

  it("names an untitled video after YouTube", () => {
    render(<EmbedView url="https://youtu.be/dQw4w9WgXcQ" title="" />);
    expect(screen.getByText("YouTube 影片")).toBeTruthy();
  });
});

describe("EmbedView: web pages", () => {
  const url = "https://example.com/article?id=1";

  it("is a link card: title, site, and a link that opens in a new tab", () => {
    const { container } = render(<EmbedView url={url} title="一篇書評" />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByText("一篇書評")).toBeTruthy();
    expect(screen.getByText("example.com")).toBeTruthy();
    const open = screen.getByRole("link", { name: "開新分頁" });
    expect(open.getAttribute("href")).toBe(url);
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("uses the site as the title when there is none", () => {
    render(<EmbedView url={url} title="" />);
    expect(screen.getAllByText("example.com").length).toBeGreaterThan(0);
  });

  it("expands into a sandboxed live page, with a hint for sites that refuse, and collapses back", () => {
    const { container } = render(<EmbedView url={url} title="一篇書評" />);
    fireEvent.click(screen.getByRole("button", { name: "展開" }));
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe(url);
    expect(frame.getAttribute("sandbox")).toContain("allow-scripts");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-top-navigation");
    expect(screen.getByText(/不允許嵌入/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "收起" }));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("never renders a link it cannot embed", () => {
    const { container } = render(<EmbedView url="javascript:alert(1)" title="x" />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
  });
});
