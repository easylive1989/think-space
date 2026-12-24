import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TranscriptionBar } from "../src/reader/TranscriptionBar";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("TranscriptionBar", () => {
  it("says how long it waits for the service's hourly quota (Groq's or OpenAI's) before going on by itself", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const none = () => {};
    render(<TranscriptionBar progress={{ state: "running", step: "transcribe", done: 3, total: 9, waitingUntil: 1_000_000 + 11.5 * 60_000 }}
      problem={null} onTranscribe={none} onCancel={none} onDismiss={none} />);
    expect(screen.getByRole("status").textContent).toContain("這個小時的額度用完了，約 12 分鐘後自動繼續（3/9）…");
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
  });

  it("says where the OpenAI key goes when OpenAI Whisper is chosen without one", () => {
    const none = () => {};
    render(<TranscriptionBar progress={null} problem="no_openai_key" onTranscribe={none} onCancel={none} onDismiss={none} />);
    expect(screen.getByRole("alert").textContent).toContain("OpenAI API key");
    expect(screen.getByRole("alert").textContent).toContain("這台裝置還沒設 key");
    expect(screen.getByRole("link", { name: "到設定" }).getAttribute("href")).toBe("/settings/ai");
  });

  it("says this device has no Groq key yet, and where to set one", () => {
    const none = () => {};
    render(<TranscriptionBar progress={null} problem="no_groq_key" onTranscribe={none} onCancel={none} onDismiss={none} />);
    expect(screen.getByRole("alert").textContent).toContain("這台裝置還沒設 key");
    expect(screen.getByRole("alert").textContent).toContain("Groq API key");
    expect(screen.getByRole("link", { name: "到設定" }).getAttribute("href")).toBe("/settings/speech");
  });
});
