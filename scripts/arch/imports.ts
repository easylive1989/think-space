/**
 * Reads the imports of the repo's TypeScript files, for the architecture tests (server/test/architecture.test.ts,
 * shared/test/architecture.test.ts, web/test/architecture.test.ts, web/test/tsx-rules.test.ts).
 * Uses the TypeScript compiler's parser only: no type checking, so it is fast.
 */
import ts from "typescript";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/** the repo's root */
export const ROOT = resolve(import.meta.dirname, "../..");

/**
 * `static`: loaded with the module that imports it. `type`: only for the type checker, gone at runtime.
 * `dynamic`: `import("…")`, loaded when the code runs it (a lazy chunk on the web).
 */
type ImportKind = "static" | "type" | "dynamic";

export interface ImportRef {
  /** the importing file, relative to the repo's root, with `/` */
  file: string;
  line: number;
  spec: string;
  kind: ImportKind;
  /** the file a relative spec points to, relative to the repo's root; undefined for a package or a missing file */
  target?: string;
}

/** a path relative to the repo's root, with `/` on every system */
const fromRoot = (abs: string) => relative(ROOT, abs).split(sep).join("/");

/** every .ts and .tsx file under a folder of the repo (not .d.ts) */
export function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (abs: string) => {
    for (const name of readdirSync(abs)) {
      if (name === "node_modules" || name === "dist") continue;
      const p = join(abs, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(fromRoot(p));
    }
  };
  walk(resolve(ROOT, dir));
  return out.sort();
}

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/** the file a relative import points to (relative to the repo's root), or undefined */
function resolveImport(file: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = resolve(ROOT, dirname(file), spec.replace(/\?.*$/, ""));
  for (const ext of EXTENSIONS) {
    const p = base + ext;
    if (existsSync(p) && statSync(p).isFile()) return fromRoot(p);
  }
  return undefined;
}

const parsed = new Map<string, ts.SourceFile>();

/** the parsed file, cached for the whole test run */
export function sourceOf(file: string): ts.SourceFile {
  let sf = parsed.get(file);
  if (!sf) {
    const text = readFileSync(resolve(ROOT, file), "utf8");
    sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    parsed.set(file, sf);
  }
  return sf;
}

/** the 1-based line of a node */
export const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

function onlyTypes(clause: ts.ImportClause | undefined): boolean {
  if (!clause) return false; // `import "x"` runs x
  if (clause.isTypeOnly) return true;
  if (clause.name) return false;
  const bindings = clause.namedBindings;
  if (!bindings || ts.isNamespaceImport(bindings)) return false;
  return bindings.elements.length > 0 && bindings.elements.every((e) => e.isTypeOnly);
}

function exportsOnlyTypes(decl: ts.ExportDeclaration): boolean {
  if (decl.isTypeOnly) return true;
  const clause = decl.exportClause;
  return !!clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((e) => e.isTypeOnly);
}

/** every import of a file: `import`, `export … from`, `import("…")` and `import("…")` types */
export function importsOf(file: string): ImportRef[] {
  const sf = sourceOf(file);
  const out: ImportRef[] = [];
  const add = (node: ts.Node, spec: string, kind: ImportKind) =>
    out.push({ file, line: lineOf(sf, node), spec, kind, target: resolveImport(file, spec) });
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text, onlyTypes(node.importClause) ? "type" : "static");
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text, exportsOnlyTypes(node) ? "type" : "static");
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) add(node, arg.text, "dynamic");
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      add(node, node.argument.literal.text, "type");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** the package an import names (`@scope/name` or `name`), or the spec itself for `node:` and relative ones */
export function packageOf(spec: string): string {
  if (spec.startsWith(".") || spec.startsWith("node:")) return spec;
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** how a broken rule is shown: `web/src/a.ts:12 imports "../b" (static)` */
export const show = (ref: ImportRef) => `${ref.file}:${ref.line} imports "${ref.spec}" (${ref.kind})`;

/**
 * Everything an entry loads with it: the files and packages reached through static imports only (not types,
 * not `import()`). Each one maps to the chain of files that brings it in, from the entry.
 */
export function staticReach(entry: string): Map<string, string[]> {
  const reach = new Map<string, string[]>([[entry, [entry]]]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift()!;
    const chain = reach.get(file)!;
    for (const ref of importsOf(file)) {
      if (ref.kind !== "static") continue;
      const key = ref.target ?? (ref.spec.startsWith(".") ? undefined : packageOf(ref.spec));
      if (!key || reach.has(key)) continue;
      reach.set(key, [...chain, key]);
      if (ref.target && /\.tsx?$/.test(ref.target)) queue.push(ref.target);
    }
  }
  return reach;
}
