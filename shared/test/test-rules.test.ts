import { describe, it, expect } from "vitest";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT, sourceFiles } from "../../scripts/arch/imports";

// Rules for the unit tests themselves (2026-12-09, Paul's ask): a test has to run some of our code. One that only
// says a constant has the value written beside it (`expect(SESSION_TTL_MS).toBe(2_592_000_000)`) tests nothing: it
// copies the value, so changing it means changing both, and no bug can make it fail.

const TEST_DIRS = ["shared/test", "server/test", "web/test", "cli/test", "trial/test"];
/** tests that check a constant computed when its module loads (the code is the expression that makes it) */
const COMPUTED_CONSTANTS = [
  // PARSER_SLOTS.max comes from the machine's CPUs, kept between two and four
  { file: "server/test/web-parse-worker.test.ts", test: "the server's parsers: at least two, at most four, a few dozen waiting" },
];
const CONSTANT = /^[A-Z][A-Z0-9_]*(\.[A-Za-z0-9_]+)*$/;

/** what can be in a test that only compares constants with literals: no call, no function */
const plain = (n: ts.Node): boolean => {
  if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isTaggedTemplateExpression(n)) return false;
  let ok = true;
  ts.forEachChild(n, (c) => { if (ok && !plain(c)) ok = false; });
  return ok;
};

/** `expect(X)` at the start of a chain like `expect(X).not.toBe(…)`, with the matchers' arguments */
function expectation(call: ts.CallExpression): { subject: ts.Expression; args: ts.Expression[] } | undefined {
  const args: ts.Expression[] = [];
  let n: ts.Expression = call;
  while (ts.isCallExpression(n) || ts.isPropertyAccessExpression(n)) {
    if (ts.isCallExpression(n)) {
      if (ts.isIdentifier(n.expression) && n.expression.text === "expect") return { subject: n.arguments[0]!, args };
      args.push(...n.arguments);
      n = n.expression;
    } else n = n.expression;
  }
  return undefined;
}

/** the tests whose every statement is an expect of a constant against literals */
export function constantOnlyTests(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ["it", "test"].includes(n.expression.text) && n.arguments.length >= 2) {
      const fn = n.arguments[1]!;
      if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
        const statements = ts.isBlock(fn.body) ? [...fn.body.statements] : [fn.body];
        const checks = statements.map((s) => {
          const e = ts.isExpressionStatement(s) ? s.expression : ts.isExpression(s) ? s : undefined;
          return e && ts.isCallExpression(e) ? expectation(e) : undefined;
        });
        if (checks.length && checks.every((c) => c && CONSTANT.test(c.subject.getText(sf)) && c.args.every(plain))) {
          found.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.arguments[0]!.getText(sf)}`);
        }
      }
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

describe("the unit tests", () => {
  it("each run some code: none only checks the value of a constant", () => {
    const found = TEST_DIRS.flatMap((d) => sourceFiles(d)).filter((f) => /\.test\.tsx?$/.test(f))
      .flatMap((f) => constantOnlyTests(f, readFileSync(resolve(ROOT, f), "utf8")))
      .filter((t) => !COMPUTED_CONSTANTS.some((c) => t.startsWith(`${c.file}:`) && t.endsWith(`"${c.test}"`)));
    expect(found, "只檢查常數值的測試沒有測到任何程式：測用到這個常數的函式，或拿掉這個測試").toEqual([]);
  });

  it("tells a constant copied into a test from a constant a function is checked against", () => {
    const tests = [
      `it("a", () => { expect(SESSION_TTL_MS).toBe(2_592_000_000); });`,
      `it("b", () => expect(ACCESS_TTL_MS).toBe(3_600_000));`,
      `it("c", () => { expect(KEYS).toEqual({ a: "X-A", b: ["x", 1 * 2] }); expect(LIMITS.max).not.toBe(0); });`,
      `it("d", () => { for (const id of ["a"]) expect(COVERS).toContainEqual(coverFor(id)); });`,
      `it("e", () => { expect(MAX).toBe(5); expect(fits(MAX)).toBe(true); });`,
      `it("f", () => { expect(limitOf("pdf")).toBe(MAX); });`,
      `it("g", () => { const x = 1; expect(MAX).toBe(x); });`,
    ].join("\n");
    expect(constantOnlyTests("x.test.ts", tests).map((t) => t.split(" ")[1])).toEqual(['"a"', '"b"', '"c"']);
  });
});
