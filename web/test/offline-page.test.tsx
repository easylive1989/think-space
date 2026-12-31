import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const server = vi.hoisted(() => ({ me: vi.fn() }));
vi.mock("../src/api/client", async (original) => ({ ...(await original<object>()), api: { me: server.me } }));
vi.mock("../src/ui/splash", () => ({ hideSplash: () => {} }));

import { ApiError } from "../src/api/client";
import { AuthProvider, useAuth } from "../src/auth/auth";
import { LOOK_MS } from "../src/offline/use-server-back";
import { OfflinePage } from "../src/pages/OfflinePage";

const unreachable = () => Promise.reject(new ApiError(0, "network", null));
beforeEach(() => { vi.useFakeTimers(); server.me.mockReset().mockImplementation(unreachable); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("who is looking, when the server cannot be asked", () => {
  let auth: ReturnType<typeof useAuth>;
  function Probe() { auth = useAuth(); return null; }
  const open = () => act(async () => { render(<AuthProvider><Probe /></AuthProvider>); });

  it("is not known: offline, not a visitor", async () => {
    await open();
    expect(auth).toMatchObject({ offline: true, owner: false, loading: false });
  });

  it("is a visitor when the server answers that something is wrong", async () => {
    server.me.mockImplementation(() => Promise.reject(new ApiError(500, "http_500", null)));
    await open();
    expect(auth).toMatchObject({ offline: false, owner: false, loading: false });
  });
});

describe("OfflinePage", () => {
  const open = () => { const reload = vi.fn(); render(<OfflinePage reload={reload} />); return reload; };
  const answers = () => server.me.mockResolvedValue({ owner: true });

  it("tries again when pressed, and says so until it knows", async () => {
    const reload = open();
    fireEvent.click(screen.getByRole("button", { name: "再試一次" }));
    expect((screen.getByRole("button", { name: "正在連線…" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {});
    expect(screen.getByRole("button", { name: "再試一次" })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    answers();
    fireEvent.click(screen.getByRole("button", { name: "再試一次" }));
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("opens the page by itself once the network is back", async () => {
    const reload = open();
    answers();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("looks now and then when the browser says nothing", async () => {
    const reload = open();
    await act(async () => { await vi.advanceTimersByTimeAsync(LOOK_MS); });
    expect(reload).not.toHaveBeenCalled();
    answers();
    await act(async () => { await vi.advanceTimersByTimeAsync(LOOK_MS); });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
