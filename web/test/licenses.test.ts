import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectLicenses } from "../vite-licenses";
import { pdfjsFiles } from "../vite-pdfjs-assets";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("collectLicenses", () => {
  const list = collectLicenses(web);
  const named = (name: string) => list.filter((p) => p.name === name);

  it("lists every package the site is built from, and the workspace's own packages are not among them", () => {
    const { dependencies } = JSON.parse(readFileSync(join(web, "package.json"), "utf8"));
    for (const name of Object.keys(dependencies)) {
      if (name.startsWith("@think/")) expect(named(name)).toEqual([]);
      else expect(named(name).length, name).toBeGreaterThan(0);
    }
    // what a workspace package brings (shared's), and what a dependency brings (Excalidraw's)
    expect(named("fractional-indexing").length).toBe(1);
    expect(named("roughjs").length).toBeGreaterThan(0);
  });

  it("credits too what the trial's Service Worker brings to the browser (the trial's build)", () => {
    const trial = collectLicenses(web, ["@sqlite.org/sqlite-wasm", "hono", "zod", "opencc-js"]);
    for (const name of ["@sqlite.org/sqlite-wasm", "hono", "zod", "opencc-js"]) {
      expect(trial.filter((p) => p.name === name).length, name).toBe(1);
      expect(named(name), `${name} not on the site's page`).toEqual([]);
    }
    expect(() => collectLicenses(web, ["no-such-package-here"])).toThrow(/not installed/);
  });

  it("gives each its version, its license and the license's text", () => {
    const react = named("react")[0]!;
    expect(react.license).toBe("MIT");
    expect(react.version).toMatch(/^19\./);
    expect(react.text).toContain("Permission is hereby granted");
    // every package says which license, and all but the public-domain ones carry a notice
    for (const p of list) {
      expect(p.license, p.name).toBeTruthy();
      if (!/unlicense|cc0|0bsd/i.test(p.license)) expect(p.text, p.name).toBeTruthy();
    }
  });

  it("writes the MIT notice of a package that ships no license file, in its holder's name", () => {
    const excalidraw = named("@excalidraw/excalidraw")[0]!;
    expect(excalidraw.version).toBe("0.18.1");
    expect(excalidraw.license).toBe("MIT");
    expect(excalidraw.text).toContain("Copyright (c) 2020 Excalidraw");
    expect(excalidraw.text).toContain("Permission is hereby granted");
    expect(named("@radix-ui/react-popover")[0]!.text).toContain("Copyright (c) 2022 WorkOS");
  });

  it("credits what foliate-js carries built in", () => {
    expect(named("@zip.js/zip.js")[0]).toMatchObject({ license: "BSD-3-Clause", version: expect.stringMatching(/^2\./) });
    expect(named("@zip.js/zip.js")[0]!.text).toContain("Gildas Lormeau");
    expect(named("fflate")[0]!.text).toContain("Arjun Barrett");
  });

  it("ships the licenses of pdf.js's fonts, cMaps and decoders beside them", () => {
    expect(pdfjsFiles()).toEqual(expect.arrayContaining([
      "cmaps/LICENSE", "iccs/LICENSE", "standard_fonts/LICENSE_FOXIT", "standard_fonts/LICENSE_LIBERATION", "wasm/LICENSE_OPENJPEG",
    ]));
    expect(pdfjsFiles().filter((f) => /quickjs/i.test(f))).toEqual([]);
  });

  it("is in order of name, each version once", () => {
    const keys = list.map((p) => `${p.name}@${p.version}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(list.map((p) => p.name)).toEqual([...list.map((p) => p.name)].sort((a, b) => a.localeCompare(b)));
  });
});
