import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/**
 * The server's own tests for what the trial runs (spaces, elements, groups, reading, library, recent, highlights,
 * mentions, search, the card wall, shared and board cards), on the trial's SQLite WASM adapter instead of
 * better-sqlite3: the same rules hold in the browser.
 */
export default defineConfig({
  root: fileURLToPath(new URL("../server", import.meta.url)),
  resolve: { alias: { "better-sqlite3": fileURLToPath(new URL("./test/wasm-better-sqlite3.ts", import.meta.url)) } },
  test: {
    include: [
      "test/domain/**/*.test.ts",
      "test/card-wall.test.ts",
      "test/links*.test.ts",
      "test/relations*.test.ts",
      "test/search*.test.ts",
      "test/shared-cards-read.test.ts",
      "test/space-revision.test.ts",
      "test/http-{elements,groups,cards,board-cards,shared-cards,highlights,library,reading,recent,relations,search,origin}.test.ts",
    ],
  },
});
