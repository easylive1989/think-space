import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/**
 * Tells of each tools/call that comes over a connected transport, and how it was answered: seen here, not in the
 * tools, so a call refused before its tool runs (wrong input, no such tool) is told of too.
 */
export function watchCalls(transport: Transport, begin: (tool: unknown) => (ok: boolean) => void): void {
  const under = new Map<string | number, (ok: boolean) => void>();
  const receive = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if ("method" in message && message.method === "tools/call" && "id" in message) under.set(message.id, begin(message.params?.name));
    receive?.(message, extra);
  };
  const send = transport.send.bind(transport);
  transport.send = (message, options) => {
    if (!("method" in message) && message.id !== undefined) {
      under.get(message.id)?.("result" in message && message.result.isError !== true);
      under.delete(message.id);
    }
    return send(message, options);
  };
}
