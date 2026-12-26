/** a call to one of the connector's tools (/mcp): who made it and how it went, nothing of what was asked or answered */
export interface ConnectorCall { at: number; app: string; tool: string; ok: boolean; ms: number }

export const CONNECTOR_CALLS_KEPT_MS = 90 * 24 * 60 * 60_000;

/** a tool's name as it is kept: a caller may send any words as one, and those are not kept */
export const connectorToolName = (name: unknown): string => (typeof name === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(name) ? name : "?");
