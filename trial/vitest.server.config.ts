import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/**
 * The server's own tests for what the trial runs and keeps in SQLite (boards, mind maps, loop diagrams, cards, groups,
 * reading, the inbox, books, the trash, highlights, mentions, search), on the trial's SQLite WASM adapter instead of
 * better-sqlite3: the same rules hold in the browser. (test/domain touches no database: npm test -w server is enough.)
 */
export default defineConfig({
  root: fileURLToPath(new URL("../server", import.meta.url)),
  resolve: { alias: { "better-sqlite3": fileURLToPath(new URL("./test/wasm-better-sqlite3.ts", import.meta.url)) } },
  test: {
    include: [
      "test/card-wall.test.ts",
      "test/links*.test.ts",
      "test/relations*.test.ts",
      "test/search*.test.ts",
      "test/shared-cards-read.test.ts",
      "test/space-revision.test.ts",
      "test/http-{elements,groups,cards,board-cards,shared-cards,highlights,library,reading,relations,search,origin,trash,listed-books,book-categories,feeds,mind-maps,loop-diagrams,article-cards,card-edits,new-cards}.test.ts",
    ],
  },
});
