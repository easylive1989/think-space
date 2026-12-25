// Loaded into the e2e server before its own code (node --import): a name that is not this machine is not found, so
// nothing a scenario does reaches another site, whatever network the machine has. Each one asked for is told in the
// server's output (server.log of a failed scenario).
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { isIP } from "node:net";

const HERE = /^(localhost|.+\.localhost|127(\.\d+){3}|::1)$/;
const lookup = dns.lookup;

dns.lookup = (hostname, options, callback) => {
  const cb = typeof options === "function" ? options : callback;
  if (isIP(hostname) || HERE.test(hostname)) return lookup(hostname, options, callback);
  console.error(`e2e: no way out to ${hostname}`);
  process.nextTick(cb, Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND", syscall: "getaddrinfo", hostname }));
};
syncBuiltinESMExports();
