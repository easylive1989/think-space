import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";

const order: string[] = [];
const mocks = vi.hoisted(() => ({ logoutFails: false }));
vi.mock("../src/api/client", () => ({
  api: {
    me: async () => ({ owner: true }),
    logout: async () => { order.push("api.logout"); if (mocks.logoutFails) throw new Error("network"); },
    logoutAll: async () => { order.push("api.logoutAll"); },
  },
}));
vi.mock("../src/settings/ai-key-vault", () => ({
  clearKeys: async () => { order.push("clearKeys"); },
}));
vi.mock("../src/ui/splash", () => ({ hideSplash: () => {} }));

import { AuthProvider, useAuth } from "../src/auth/auth";
import { keptOf, useKeep } from "../src/ui/kept";

let auth: ReturnType<typeof useAuth>;
function Probe() { auth = useAuth(); return null; }
const mount = async () => { await act(async () => { render(<AuthProvider><Probe /></AuthProvider>); }); };

afterEach(() => { cleanup(); order.length = 0; mocks.logoutFails = false; });

describe("signing out", () => {
  it("forgets this browser's AI keys first, then tells the server", async () => {
    await mount();
    await act(async () => { await auth.logout(); });
    expect(order).toEqual(["clearKeys", "api.logout"]);
    expect(auth.owner).toBe(false);
  });

  it("has forgotten them even when the server cannot be told", async () => {
    await mount();
    mocks.logoutFails = true;
    await act(async () => { await auth.logout().catch(() => {}); });
    expect(order).toEqual(["clearKeys", "api.logout"]);
  });

  it("forgets them too when this device signs every device out", async () => {
    await mount();
    await act(async () => { await auth.logoutAll(); });
    expect(order).toEqual(["clearKeys", "api.logoutAll"]);
  });

  it("keeps no list in memory once signed out", async () => {
    await mount();
    renderHook(() => useKeep()).result.current("spaces", ["快思慢想"]);
    expect(keptOf("spaces")).toBeTruthy();
    await act(async () => { await auth.logout(); });
    expect(keptOf("spaces")).toBeUndefined();
  });
});
