import { CONNECTOR_CALLS_KEPT_MS, connectorToolName } from "../domain/connector-call";
import type { ConnectorCallRepository } from "../domain/repositories";

/** what the connector's callers did, for whoever looks in the database (docs/adr/0111-agent-log-and-connector-calls.md) */
export interface ConnectorCallService {
  /** a call of `app` began now; what it returns is called once with how it ended. Never throws: the call goes on without its record */
  begin(app: string, tool: unknown): (ok: boolean) => void;
  /** what was called more than ninety days ago is forgotten; the scheduled task */
  forgetOld(): void;
}

export function createConnectorCallService(deps: { calls: ConnectorCallRepository; now: () => number }): ConnectorCallService {
  return {
    begin(app, tool) {
      const at = deps.now();
      return (ok) => {
        try {
          deps.calls.add({ at, app, tool: connectorToolName(tool), ok, ms: deps.now() - at });
        } catch (err) {
          console.error("connector: could not keep a call:", err instanceof Error ? err.message : err);
        }
      };
    },
    forgetOld: () => deps.calls.forgetBefore(deps.now() - CONNECTOR_CALLS_KEPT_MS),
  };
}
