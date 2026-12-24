import { ConfigError, loadConfig, type Config } from "./config";
import { startServer } from "./boot";

let config: Config;
try {
  config = loadConfig(process.env);
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const running = await startServer({ config });
console.log(`listening on :${running.port}`);

const SHUTDOWN_TIMEOUT_MS = 25_000;
const stop = (signal: string) => {
  console.log(`${signal}: shutting down`);
  // always exit 0: Litestream (deploy/entrypoint.sh) uploads its last changes only after a clean exit, and what is
  // committed is safe either way
  setTimeout(() => {
    console.error("shutdown timed out");
    process.exit(0);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  running.shutdown().then(
    () => process.exit(0),
    (err) => { console.error(err); process.exit(0); },
  );
};
process.once("SIGTERM", () => stop("SIGTERM"));
process.once("SIGINT", () => stop("SIGINT"));
