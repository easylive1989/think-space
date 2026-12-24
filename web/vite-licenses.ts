import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/** a package the site is built from, as the 開放原始碼授權 page (pages/LicensesPage.tsx) lists it */
export interface PackageLicense {
  name: string;
  version: string;
  /** as its package.json says: MIT, Apache-2.0, … */
  license: string;
  /** its license file, the notice its license asks to be kept; absent when it ships none and its license needs none */
  text?: string;
}

/**
 * Who holds the copyright of packages published without their license file (their repositories have it), by the
 * start of the name. Anyone else's is the author its package.json names.
 */
const HOLDERS: [prefix: string, holder: string][] = [
  ["@excalidraw/", "2020 Excalidraw"],
  ["@radix-ui/", "2022 WorkOS"],
];

const mitNotice = (holder: string) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

/** zip.js's LICENSE (BSD-3-Clause), from its repository */
const ZIP_JS_NOTICE = `BSD 3-Clause License

Copyright (c) 2023, Gildas Lormeau

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

/**
 * Packages another one carries built in, with neither a manifest nor a license file of theirs: by the package that
 * carries them. The version is the range it is built from (its devDependencies)
 */
const BUILT_IN: Record<string, { name: string; license: string; text: string }[]> = {
  "foliate-js": [
    { name: "@zip.js/zip.js", license: "BSD-3-Clause", text: ZIP_JS_NOTICE },
    { name: "fflate", license: "MIT", text: mitNotice("2026 Arjun Barrett").trim() },
  ],
};

interface Manifest {
  name: string; version: string; private?: boolean;
  license?: unknown; licenses?: unknown;
  author?: string | { name?: string };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** the installed package's folder, looking up from `from` as Node does */
function findPackage(name: string, from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const root = join(dir, "node_modules", name);
    if (existsSync(join(root, "package.json"))) return root;
    if (dirname(dir) === dir) return undefined;
  }
}

function licenseOf(pkg: Manifest): string {
  if (typeof pkg.license === "string") return pkg.license;
  // the old way of saying it: [{ type, url }]
  const old = Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => (l as { type?: unknown }).type).filter((t) => typeof t === "string") : [];
  return old.join(" OR ");
}

function holderOf(pkg: Manifest): string | undefined {
  const known = HOLDERS.find(([prefix]) => pkg.name.startsWith(prefix));
  if (known) return known[1];
  const author = typeof pkg.author === "string" ? pkg.author : pkg.author?.name;
  // "Name <mail> (site)": the name
  return author?.replace(/\s*[<(].*$/, "").trim() || undefined;
}

function textOf(dir: string, pkg: Manifest, license: string): string | undefined {
  const file = readdirSync(dir).find((name) => /^(licen[sc]e|copying)/i.test(name));
  if (file) return readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n").trim();
  const holder = holderOf(pkg);
  return license === "MIT" && holder ? mitNotice(holder).trim() : undefined;
}

/**
 * Every package the site at `root` (web/) is built from: its dependencies and theirs, not what only builds or tests
 * it. The workspace's own packages (private) are followed, not listed. More than ends up in the bundle (a dependency
 * may bring a tool it only builds with), which errs on the side of crediting. A version each once, by name.
 */
export function collectLicenses(root: string, extra: readonly string[] = []): PackageLicense[] {
  const found = new Map<string, PackageLicense>();
  const walked = new Set<string>();
  const walk = (dir: string) => {
    if (walked.has(dir)) return;
    walked.add(dir);
    const pkg: Manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (!pkg.private) {
      const license = licenseOf(pkg) || "見授權文字";
      const text = textOf(dir, pkg, license);
      found.set(`${pkg.name}@${pkg.version}`, { name: pkg.name, version: pkg.version, license, ...(text ? { text } : {}) });
      for (const inside of BUILT_IN[pkg.name] ?? []) {
        const version = (pkg.devDependencies?.[inside.name] ?? "").replace(/^[^\d]*/, "");
        found.set(`${inside.name}@${version}`, { ...inside, version });
      }
    }
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      const dep = findPackage(name, dir);
      if (dep) walk(dep);
    }
  };
  walk(root);
  // packages that reach the browser another way (the trial's Service Worker), and theirs
  for (const name of extra) {
    const dir = findPackage(name, root);
    if (!dir) throw new Error(`licenses: ${name} is not installed`);
    walk(dir);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

const ID = "virtual:licenses";

/** `virtual:licenses`: the list, read from node_modules as the site is built (or served, or tested), so it is never out of date */
export function licenses(extra: readonly string[] = []): Plugin {
  const root = dirname(fileURLToPath(import.meta.url));
  return {
    name: "think-licenses",
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    load: (id) => (id === `\0${ID}` ? `export default ${JSON.stringify(collectLicenses(root, extra))};` : undefined),
  };
}
