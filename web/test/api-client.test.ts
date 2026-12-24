import { describe, it, expect, vi, afterEach } from "vitest";
import { api } from "../src/api/client";

interface Call { url: string; init: RequestInit & { body?: any } }
function stubFetch(status: number, body: unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init: init as Call["init"] });
    return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("api client", () => {
  it("saves elements with credentials, JSON body and keepalive when asked", async () => {
    const calls = stubFetch(200, { savedAt: 1, versions: { e1: 1 } });
    const res = await api.saveElements("s1", { upserts: [], deletes: ["e1"] }, { keepalive: true });
    expect(res).toEqual({ savedAt: 1, versions: { e1: 1 } });
    expect(calls[0]).toMatchObject({ url: "/api/spaces/s1/elements", init: { method: "PUT", credentials: "same-origin", keepalive: true } });
    expect(JSON.parse(calls[0]!.init.body)).toEqual({ upserts: [], deletes: ["e1"] });
  });

  it("turns error responses into ApiError with the server code", async () => {
    stubFetch(409, { error: "element_in_other_space", id: "x" });
    await expect(api.saveElements("s1", { upserts: [], deletes: [] })).rejects.toMatchObject({ status: 409, code: "element_in_other_space" });
  });

  it("reports network failures as status 0", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    await expect(api.me()).rejects.toMatchObject({ status: 0, code: "network" });
  });

  it("encodes space ids in paths", async () => {
    const calls = stubFetch(200, { space: {}, elements: [] });
    await api.getElements("a/b");
    expect(calls[0]!.url).toBe("/api/spaces/a%2Fb/elements");
  });

  it("handles empty 204 responses", async () => {
    stubFetch(204, null);
    await expect(api.deleteSpace("s1")).resolves.toBeUndefined();
  });
});
