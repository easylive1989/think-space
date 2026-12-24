import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TranslationBar } from "../src/reader/TranslationBar";

afterEach(cleanup);

const none = () => {};

describe("TranslationBar", () => {
  it("says a translation being made replaces the original once done, and offers to cancel it", () => {
    render(<TranslationBar progress={{ state: "running", done: 1, total: 3, body: "" }} problem={null} onCancel={none} onDismiss={none} />);
    expect(screen.getByRole("status").textContent).toContain("翻譯中 1/3…翻好後中文會取代原文");
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
  });

  it("offers 再試一次 after a failure only when the article may be translated", () => {
    const failed = { state: "failed" as const, reason: "error" as const, message: "翻譯失敗" };
    const { rerender } = render(<TranslationBar progress={failed} problem={null} onTranslate={none} onCancel={none} onDismiss={none} />);
    expect(screen.getByRole("button", { name: "再試一次" })).toBeTruthy();
    rerender(<TranslationBar progress={failed} problem={null} onCancel={none} onDismiss={none} />);
    expect(screen.getByText("翻譯失敗，請再試一次。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "再試一次" })).toBeNull();
  });

  it("shows nothing when no translation is being made", () => {
    const { container } = render(<TranslationBar progress={{ state: "idle" }} problem={null} onCancel={none} onDismiss={none} />);
    expect(container.textContent).toBe("");
  });
});
