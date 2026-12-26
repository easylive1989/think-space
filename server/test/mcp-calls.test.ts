import { describe, expect, it } from "vitest";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { watchCalls } from "../src/mcp/calls";

function watched() {
  const seen: [unknown, boolean][] = [];
  const transport: Transport = { start: async () => {}, send: async () => {}, close: async () => { transport.onclose?.(); }, onmessage: () => {} };
  watchCalls(transport, (tool) => (ok) => { seen.push([tool, ok]); });
  const call = (id: number, name: string) => transport.onmessage!({ jsonrpc: "2.0", id, method: "tools/call", params: { name } });
  const answer = (id: number) => transport.send({ jsonrpc: "2.0", id, result: {} });
  return { seen, transport, call, answer };
}

describe("the calls seen on a transport", () => {
  it("tells of both calls of a batch that uses an id twice", async () => {
    const w = watched();
    w.call(1, "create_note");
    w.call(1, "list_spaces");
    await w.answer(1);
    await w.answer(1);
    expect(w.seen).toEqual([["create_note", true], ["list_spaces", true]]);
  });

  it("tells of a cancelled call once, and of one never answered when the transport closes", async () => {
    const w = watched();
    w.call(1, "create_note");
    w.transport.onmessage!({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } });
    expect(w.seen).toEqual([["create_note", false]]);
    w.call(2, "search");
    await w.transport.close();
    expect(w.seen).toEqual([["create_note", false], ["search", false]]);
  });
});
