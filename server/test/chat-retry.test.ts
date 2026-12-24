import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { fetchRetried } from "../src/infrastructure/ai/chat";

async function serve(statuses: number[]) {
  let calls = 0;
  const server = createServer((_req, res) => { res.writeHead(statuses[Math.min(calls++, statuses.length - 1)]!); res.end("x"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, calls: () => calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const signal = () => new AbortController().signal;

describe("asking a provider again", () => {
  it("asks twice more when it is busy or failed on its side, then gives its answer", async () => {
    const s = await serve([503, 429, 200]);
    expect((await fetchRetried(s.url, { signal: signal() }, [1, 1])).status).toBe(200);
    expect(s.calls()).toBe(3);
    await s.close();
    const t = await serve([500]);
    expect((await fetchRetried(t.url, { signal: signal() }, [1, 1])).status).toBe(500);
    expect(t.calls()).toBe(3);
    await t.close();
  });

  it("does not ask again for a bad key or request", async () => {
    const s = await serve([401, 200]);
    expect((await fetchRetried(s.url, { signal: signal() }, [1, 1])).status).toBe(401);
    expect(s.calls()).toBe(1);
    await s.close();
  });

  it("stops waiting when asked to", async () => {
    const s = await serve([503, 200]);
    const c = new AbortController();
    const asked = fetchRetried(s.url, { signal: c.signal }, [60_000]);
    setTimeout(() => c.abort(new Error("stopped")), 50);
    await expect(asked).rejects.toThrow("stopped");
    await s.close();
  });
});
