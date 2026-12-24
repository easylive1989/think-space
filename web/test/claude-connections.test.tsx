import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ oauthConnections: vi.fn(), disconnectOAuth: vi.fn() }));
vi.mock("../src/api/client", async (orig) => ({
  ...(await orig<typeof import("../src/api/client")>()),
  api: { oauthConnections: mocks.oauthConnections, disconnectOAuth: mocks.disconnectOAuth },
}));

import { ClaudeConnections } from "../src/pages/ClaudeConnections";

afterEach(() => { cleanup(); vi.restoreAllMocks(); mocks.oauthConnections.mockReset(); mocks.disconnectOAuth.mockReset(); });

describe("ClaudeConnections", () => {
  it("says how to connect, and that nothing is connected yet", async () => {
    mocks.oauthConnections.mockResolvedValue([]);
    render(<ClaudeConnections />);
    expect(await screen.findByText("還沒有連接任何 AI。")).toBeTruthy();
    expect(screen.getByText(`${window.location.origin}/mcp`)).toBeTruthy();
  });

  it("lists the connections and disconnects one once that is confirmed", async () => {
    const now = Date.now();
    mocks.oauthConnections.mockResolvedValueOnce([
      { id: "k1", clientName: "Claude", createdAt: now - 3 * 86_400_000, usedAt: now, canWrite: false },
    ]).mockResolvedValueOnce([]);
    mocks.disconnectOAuth.mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<ClaudeConnections />);
    expect(await screen.findByText("Claude")).toBeTruthy();
    expect(screen.getByText(/只能讀 · 3 天前連接 · 上次使用 剛剛/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "中斷連線" }));
    await waitFor(() => expect(mocks.disconnectOAuth).toHaveBeenCalledWith("k1"));
    expect(await screen.findByText("還沒有連接任何 AI。")).toBeTruthy();
  });

  it("keeps a connection when disconnecting is not confirmed", async () => {
    mocks.oauthConnections.mockResolvedValue([{ id: "k1", clientName: "Claude", createdAt: 0, usedAt: 0, canWrite: true }]);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<ClaudeConnections />);
    fireEvent.click(await screen.findByRole("button", { name: "中斷連線" }));
    expect(screen.getByText(/可讀可寫/)).toBeTruthy();
    expect(mocks.disconnectOAuth).not.toHaveBeenCalled();
  });
});
