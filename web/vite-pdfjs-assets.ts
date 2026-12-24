import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, normalize, sep } from "node:path";
import type { Plugin } from "vite";

const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const version: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

/** where the app asks for them (books/pdfjs.ts): under /assets/, which the server caches for good, by pdf.js's version */
const PDFJS_ASSETS = `/assets/pdfjs-${version}/`;

/**
 * cMaps (without which a Chinese PDF that does not carry its fonts shows no text), the standard fonts, the image
 * decoders and colour profiles. Not quickjs: a PDF's scripts never run (enableScripting is off).
 * Their LICENSE files go with them: Adobe, Foxit, Liberation, OpenJPEG and the others ask for that.
 */
const DIRS = ["cmaps", "standard_fonts", "wasm", "iccs"];
const wanted = (name: string) => !name.startsWith("quickjs") && name !== "LICENSE_QUICKJS";

export const pdfjsFiles = () => DIRS.flatMap((dir) => readdirSync(join(root, dir)).filter(wanted).map((name) => `${dir}/${name}`));

/**
 * pdf.js's data files, served from node_modules while developing and written into the build beside the other
 * assets, so the app never depends on a CDN and nothing is copied into the source tree.
 */
export function pdfjsAssets(): Plugin {
  return {
    name: "think-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0] ?? "";
        if (!path.startsWith(PDFJS_ASSETS)) return next();
        const file = normalize(join(root, decodeURIComponent(path.slice(PDFJS_ASSETS.length))));
        const name = file.slice(root.length + 1);
        if (!file.startsWith(root + sep) || !DIRS.includes(name.split(sep)[0]!) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          return res.end();
        }
        if (file.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const name of pdfjsFiles()) {
        this.emitFile({ type: "asset", fileName: `${PDFJS_ASSETS.slice(1)}${name}`, source: readFileSync(join(root, name)) });
      }
    },
  };
}
