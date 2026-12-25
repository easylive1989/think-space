import { readFileSync } from "node:fs";
import { join } from "node:path";
import { equal } from "../assert";
import { chromiumArgs, type Harness } from "../harness";

/**
 * No scenario reaches another site: neither the browser nor the server finds one, whatever network the machine has
 * (web/e2e/harness.ts, web/e2e/offline.mjs). What a scenario needs of another site it answers itself.
 */
export async function run(h: Harness) {
  // 1. the browser, straight to a site that is really there
  const page = await h.newPage({ loggedIn: true });
  const said = await page.goto("https://example.com/").then(() => "opened", (err: Error) => /net::\w+/.exec(err.message)?.[0]);
  equal(said, "net::ERR_NAME_NOT_RESOLVED", "another site in the browser");
  await page.goto(`${h.baseUrl}/inbox`);
  equal(new URL(page.url()).pathname, "/inbox", "the site itself opens");

  // 2. the server, asked to save a page of that site
  const saved = await h.api("/api/articles/import", { method: "POST", body: JSON.stringify({ url: "https://example.com/" }) });
  equal([saved.ok, ((await saved.json()) as { error?: string }).error], [false, "fetch_failed"], "another site saved by the server");
  equal(readFileSync(join(h.dataDir, "server.log"), "utf8").includes("e2e: no way out to example.com"), true, "stopped before it left the machine");

  // 3. a name a scenario serves itself still is
  equal(chromiumArgs({ "x.com": "127.0.0.1" })[1]!.includes("MAP x.com 127.0.0.1, MAP * ~NOTFOUND"), true, "a scenario's own names come first");
}
