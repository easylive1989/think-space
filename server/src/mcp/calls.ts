import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

type Ended = (ok: boolean) => void;

/**
 * Tells of each tools/call that comes over a connected transport, and how it was answered: seen here, not in the
 * tools, so a call refused before its tool runs (wrong input, no such tool) is told of too. One that is cancelled, or
 * never answered before the transport closes, did not work as far as its caller knows (its tool may still have run).
 */
export function watchCalls(transport: Transport, begin: (tool: unknown) => Ended): void {
  /** by request id; a batch may use an id twice, and both are told of */
  const under = new Map<string | number, Ended[]>();
  const end = (id: string | number, ok: boolean) => {
    const waiting = under.get(id);
    waiting?.shift()?.(ok);
    if (!waiting?.length) under.delete(id);
  };
  const receive = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if ("method" in message && message.method === "tools/call" && "id" in message) {
      under.set(message.id, [...(under.get(message.id) ?? []), begin(message.params?.name)]);
    } else if ("method" in message && message.method === "notifications/cancelled") {
      const id = message.params?.requestId;
      if (typeof id === "string" || typeof id === "number") end(id, false);
    }
    receive?.(message, extra);
  };
  const send = transport.send.bind(transport);
  transport.send = (message, options) => {
    if (!("method" in message) && message.id !== undefined) end(message.id, "result" in message && message.result.isError !== true);
    return send(message, options);
  };
  const closed = transport.onclose;
  transport.onclose = () => {
    for (const [id, waiting] of [...under]) for (let n = waiting.length; n > 0; n--) end(id, false);
    closed?.();
  };
}
