import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ owner: true, oauthRequest: vi.fn(), oauthDecide: vi.fn(), assigned: [] as string[] }));
vi.mock("../src/ui/leave-site", () => ({ leaveTo: (u: string) => mocks.assigned.push(u) }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: mocks.owner, loading: false }) }));
vi.mock("../src/api/client", async (orig) => ({
  ...(await orig<typeof import("../src/api/client")>()),
  api: { oauthRequest: mocks.oauthRequest, oauthDecide: mocks.oauthDecide },
}));

import { AuthorizePage } from "../src/pages/AuthorizePage";
import { ApiError } from "../src/api/client";

const QUERY = "response_type=code&client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&state=s";
let assigned: string[];
beforeEach(() => {
  window.history.replaceState(null, "", `/oauth/authorize?${QUERY}`);
  mocks.assigned.length = 0;
  assigned = mocks.assigned;
});
afterEach(() => { cleanup(); mocks.owner = true; mocks.oauthRequest.mockReset(); mocks.oauthDecide.mockReset(); });

describe("AuthorizePage", () => {
  it("sends someone not logged in to log in, and back here after", () => {
    mocks.owner = false;
    render(<AuthorizePage />);
    expect(screen.getByRole("link", { name: "登入" }).getAttribute("href")).toBe(`/login?next=${encodeURIComponent(`/oauth/authorize?${QUERY}`)}`);
    expect(mocks.oauthRequest).not.toHaveBeenCalled();
  });

  it("asks the owner, saying what Claude may read and where it goes back to", async () => {
    mocks.oauthRequest.mockResolvedValue({ clientName: "Claude", redirectUri: "https://claude.ai/api/mcp/auth_callback" });
    render(<AuthorizePage />);
    expect(await screen.findByRole("heading", { name: "允許 Claude 使用你的 Think Space？" })).toBeTruthy();
    expect(mocks.oauthRequest).toHaveBeenCalledWith(QUERY);
    // reading only, unless the owner ticks 也允許修改; deleting never
    const write = screen.getByRole("checkbox", { name: /也允許修改/ }) as HTMLInputElement;
    expect(write.checked).toBe(false);
    expect(screen.getByText(/只能讀，不能修改或刪除/)).toBeTruthy();
    fireEvent.click(write);
    expect(screen.getByText(/可以新增與修改，但不能刪除/)).toBeTruthy();
    expect(screen.getByText(/claude\.ai/)).toBeTruthy();
  });

  it("names ChatGPT by where the code goes back to, not by the name the client gave itself", async () => {
    mocks.oauthRequest.mockResolvedValue({ clientName: "Totally Claude", redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect" });
    render(<AuthorizePage />);
    expect(await screen.findByRole("heading", { name: "允許 ChatGPT 使用你的 Think Space？" })).toBeTruthy();
    expect(screen.getByText(/chatgpt\.com/)).toBeTruthy();
    // the link may be someone else's, for their own ChatGPT
    expect(screen.getByText(/只有你自己剛才從 ChatGPT 發起的連線，才按「允許」/)).toBeTruthy();
  });

  it("names Muse by where the code goes back to (2026-12-10)", async () => {
    mocks.oauthRequest.mockResolvedValue({ clientName: "Hatch", redirectUri: "https://muse.ai/api/hatch/oauth/callback" });
    render(<AuthorizePage />);
    expect(await screen.findByRole("heading", { name: "允許 Muse 使用你的 Think Space？" })).toBeTruthy();
    expect(screen.getByText(/muse\.ai/)).toBeTruthy();
  });

  it("names a program on this computer by the name it gave itself", async () => {
    mocks.oauthRequest.mockResolvedValue({ clientName: "Claude Code", redirectUri: "http://localhost:3118/callback" });
    render(<AuthorizePage />);
    expect(await screen.findByRole("heading", { name: "允許 Claude Code 使用你的 Think Space？" })).toBeTruthy();
  });

  it("sends the browser back to Claude with the owner's answer", async () => {
    mocks.oauthRequest.mockResolvedValue({ clientName: "Claude", redirectUri: "https://claude.ai/api/mcp/auth_callback" });
    mocks.oauthDecide.mockResolvedValue({ redirect: "https://claude.ai/api/mcp/auth_callback?code=abc&state=s" });
    render(<AuthorizePage />);
    fireEvent.click(await screen.findByRole("button", { name: "允許" }));
    await waitFor(() => expect(assigned).toEqual(["https://claude.ai/api/mcp/auth_callback?code=abc&state=s"]));
    expect(mocks.oauthDecide).toHaveBeenCalledWith(expect.objectContaining({ client_id: "c1", state: "s" }), "allow", false);
  });

  it("lets Claude write only when 也允許修改 is ticked", async () => {
    mocks.oauthRequest.mockResolvedValue({ clientName: "Claude", redirectUri: "https://claude.ai/api/mcp/auth_callback" });
    mocks.oauthDecide.mockResolvedValue({ redirect: "https://claude.ai/api/mcp/auth_callback?code=abc&state=s" });
    render(<AuthorizePage />);
    fireEvent.click(await screen.findByRole("checkbox", { name: /也允許修改/ }));
    fireEvent.click(screen.getByRole("button", { name: "允許" }));
    await waitFor(() => expect(mocks.oauthDecide).toHaveBeenCalledWith(expect.objectContaining({ client_id: "c1" }), "allow", true));
  });

  it("says what is wrong with a request it will not send back, and sends nothing", async () => {
    mocks.oauthRequest.mockRejectedValue(new ApiError(400, "invalid_redirect_uri", null));
    render(<AuthorizePage />);
    expect((await screen.findByRole("alert")).textContent).toContain("這台電腦以外的地方");
    expect(screen.queryByRole("button", { name: "允許" })).toBeNull();
    expect(assigned).toEqual([]);
  });
});
