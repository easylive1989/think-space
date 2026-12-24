import { describe, it, expect } from "vitest";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const server = (p: string) => fileURLToPath(new URL(`../../server/src/${p}`, import.meta.url));

/** the server modules the trial runs in the browser: none of them may bring Node (or a native module) in */
export const TRIAL_SERVER_MODULES = [
  "db/schema.ts",
  "http/validation.ts",
  "search/normalize.ts",
];

async function inputsOf(entry: string) {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: "browser", format: "esm", metafile: true, logLevel: "silent" })
    .catch((err: { errors?: { text: string }[] }) => ({ errors: err.errors ?? [{ text: String(err) }], metafile: undefined }));
  return { errors: result.errors.map((e) => e.text), inputs: Object.keys(result.metafile?.inputs ?? {}) };
}

describe("the server modules the trial uses build for the browser", () => {
  for (const mod of TRIAL_SERVER_MODULES) {
    it(mod, async () => {
      const { errors, inputs } = await inputsOf(server(mod));
      expect(errors).toEqual([]);
      expect(inputs.filter((p) => /better-sqlite3|sharp|^node:/.test(p))).toEqual([]);
    });
  }

  it("the trial's app, with every server module it brings", async () => {
    const { errors, inputs } = await inputsOf(fileURLToPath(new URL("../src/app.ts", import.meta.url)));
    expect(errors).toEqual([]);
    expect(inputs.filter((p) => /better-sqlite3|sharp|linkedom|defuddle|@anthropic-ai|@modelcontextprotocol|^node:/.test(p))).toEqual([]);
  });

  it("search brings only the traditional-to-simplified dictionary (not all of OpenCC's)", async () => {
    const result = await build({ entryPoints: [server("search/normalize.ts")], bundle: true, write: false, platform: "browser", format: "esm", minify: true, logLevel: "silent" });
    expect(result.outputFiles[0]!.contents.byteLength).toBeLessThan(400_000);
  });
});
