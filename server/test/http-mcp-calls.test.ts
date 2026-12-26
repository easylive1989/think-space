import { describe, expect, it } from "vitest";
import { connect, makeApp } from "./helpers";
import { CONNECTOR_CALLS_KEPT_MS } from "../src/domain/connector-call";

// what the connector's callers did (docs/adr/0111-agent-log-and-connector-calls.md): connector_calls
const API_TOKEN = "k".repeat(40);
type Made = ReturnType<typeof makeApp>;
const rpc = (m: Made, token: string, method: string, params: Record<string, unknown> = {}, extra: Record<string, string> = {}) =>
  m.app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, ...extra },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
const calls = (m: Made) => m.db.prepare("SELECT at, app, tool, ok, ms FROM connector_calls ORDER BY id").all();

describe("the connector's calls", () => {
  it("are kept: who called which tool, and whether it worked; nothing of what was asked or answered", async () => {
    const m = makeApp({ apiToken: API_TOKEN });
    const { tokens } = await connect(m.app);
    expect((await rpc(m, tokens.access_token, "tools/list")).status).toBe(200);
    expect(calls(m)).toEqual([]);
    await rpc(m, tokens.access_token, "tools/call", { name: "search", arguments: { query: "秘密" } });
    await rpc(m, API_TOKEN, "tools/call", { name: "read_article", arguments: { article: "nope" } }, { "x-think-apply": "yes" });
    // refused before the tool runs: its input is wrong
    await rpc(m, API_TOKEN, "tools/call", { name: "search", arguments: {} });
    const at = m.clock.t;
    expect(calls(m)).toEqual([
      { at, app: "Claude", tool: "search", ok: 1, ms: 0 },
      { at, app: "API token", tool: "read_article", ok: 0, ms: 0 },
      { at, app: "API token", tool: "search", ok: 0, ms: 0 },
    ]);
  });

  it("keeps no words a caller made up as a tool's name", async () => {
    const m = makeApp({ apiToken: API_TOKEN });
    await rpc(m, API_TOKEN, "tools/call", { name: "使用者的秘密 內容", arguments: {} });
    expect(calls(m)).toMatchObject([{ tool: "?", ok: 0 }]);
  });

  it("answers as well when they cannot be kept", async () => {
    const m = makeApp({ apiToken: API_TOKEN });
    m.db.exec("DROP TABLE connector_calls");
    const res = await rpc(m, API_TOKEN, "tools/call", { name: "list_spaces", arguments: {} });
    expect((await res.json()).result.isError).toBeUndefined();
  });

  it("are forgotten after ninety days", async () => {
    const m = makeApp({ apiToken: API_TOKEN });
    await rpc(m, API_TOKEN, "tools/call", { name: "list_spaces", arguments: {} });
    m.clock.t += CONNECTOR_CALLS_KEPT_MS;
    m.services.connectorCalls.forgetOld();
    expect(calls(m)).toHaveLength(1);
    m.clock.t += 1;
    m.services.connectorCalls.forgetOld();
    expect(calls(m)).toEqual([]);
  });
});
