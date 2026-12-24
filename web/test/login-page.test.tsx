import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({ assign: vi.fn(), options: { password: true, google: true } as { password: boolean; google: boolean } | Error }));
vi.mock("../src/ui/leave-site", () => ({ leaveTo: mocks.assign }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ login: vi.fn() }) }));
vi.mock("../src/api/client", async (real) => ({
  ...(await real<typeof import("../src/api/client")>()),
  api: { authOptions: () => (mocks.options instanceof Error ? Promise.reject(mocks.options) : Promise.resolve(mocks.options)) },
}));

import { LoginPage } from "../src/pages/LoginPage";

const show = (search = "") => {
  window.history.replaceState(null, "", `/login${search}`);
  render(<Router hook={memoryLocation({ path: "/login" }).hook}><LoginPage /></Router>);
};

afterEach(() => { cleanup(); mocks.options = { password: true, google: true }; vi.restoreAllMocks(); });

describe("LoginPage", () => {
  it("offers Google 登入 beside the password where both are there, and goes to Google by way of the server", async () => {
    show("?next=/spaces");
    fireEvent.click(await screen.findByRole("button", { name: "用 Google 登入" }));
    expect(mocks.assign).toHaveBeenCalledWith("/api/auth/google/start?next=%2Fspaces");
    expect(screen.getByLabelText("密碼")).toBeTruthy();
  });

  it("has Google alone on an account with no password", async () => {
    mocks.options = { password: false, google: true };
    show();
    await screen.findByRole("button", { name: "用 Google 登入" });
    expect(screen.queryByLabelText("密碼")).toBeNull();
  });

  it("is the password alone without Google, or when the server does not say", async () => {
    mocks.options = { password: true, google: false };
    show();
    await screen.findByLabelText("密碼");
    expect(screen.queryByRole("button", { name: "用 Google 登入" })).toBeNull();
    cleanup();
    mocks.options = new Error("offline");
    show();
    await screen.findByLabelText("密碼");
  });

  it("links to the privacy policy", async () => {
    show();
    await screen.findByLabelText("密碼");
    expect(screen.getByRole("link", { name: "隱私權政策" }).getAttribute("href")).toBe("/privacy");
  });

  it("says why a sign-in that came back did not sign in", async () => {
    show("?error=not_invited");
    expect((await screen.findByRole("alert")).textContent).toContain("這個 Google 帳號不是這個網站的擁有者");
  });
});
