import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EmbedDialog } from "../src/canvas/EmbedDialog";

afterEach(cleanup);

describe("EmbedDialog", () => {
  it("opens focused on the link and can't add without one", () => {
    render(<EmbedDialog onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "網址" }));
    expect((screen.getByRole("button", { name: "加入" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("adds the trimmed link and title", () => {
    const onSubmit = vi.fn();
    render(<EmbedDialog onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByRole("textbox", { name: "網址" }), { target: { value: " https://youtu.be/dQw4w9WgXcQ " } });
    fireEvent.change(screen.getByRole("textbox", { name: "標題（選填）" }), { target: { value: " 訪談 " } });
    fireEvent.click(screen.getByRole("button", { name: "加入" }));
    expect(onSubmit).toHaveBeenCalledWith({ url: "https://youtu.be/dQw4w9WgXcQ", title: "訪談" });
  });

  it("explains a link it cannot embed instead of adding it", () => {
    const onSubmit = vi.fn();
    render(<EmbedDialog onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByRole("textbox", { name: "網址" }), { target: { value: "example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "加入" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("http");
  });

  it("closes on Escape and on 取消", () => {
    const onClose = vi.fn();
    render(<EmbedDialog onClose={onClose} onSubmit={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "網址" }), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
