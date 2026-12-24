import { describe, it, expect } from "vitest";
import { importsOf, packageOf, show, sourceFiles, type ImportRef } from "../../scripts/arch/imports";

// The server's layers (CLAUDE.md「伺服器分層（DDD）」, docs/superpowers/specs/2026-10-29-domain-layer-design.md):
// domain/ → application/ → infrastructure/, with http/ and mcp/ only turning requests into use cases.
// services.ts and workspace.ts put the layers together; they may import anything.

const SRC = "server/src/";
const files = sourceFiles("server/src");
const refsIn = (dir: string) => files.filter((f) => f.startsWith(SRC + dir + "/")).flatMap(importsOf);
/** the top folder (or file) of server/src a relative import lands in, e.g. "domain" or "services.ts" */
const layerOf = (ref: ImportRef) => (ref.target?.startsWith(SRC) ? ref.target.slice(SRC.length).split("/")[0] : undefined);
const external = (ref: ImportRef) => !ref.spec.startsWith(".");

describe("the server's layers", () => {
  it("domain/ is plain TypeScript: it imports only domain/, @think/shared and node:crypto (types too)", () => {
    const allowed = new Set(["@think/shared", "node:crypto"]);
    const broken = refsIn("domain").filter((r) => (external(r) ? !allowed.has(packageOf(r.spec)) : layerOf(r) !== "domain"));
    expect(broken.map(show), "業務規則只寫在 domain/，不碰 SQLite、Hono、檔案或網路；需要的東西用 domain/repositories.ts 的介面").toEqual([]);
  });

  it("application/ imports only domain/ and application/ (types too), and no database, HTTP or AI package", () => {
    const allowed = new Set(["@think/shared", "zod", "node:crypto", "node:path"]);
    const broken = refsIn("application").filter((r) =>
      external(r) ? !allowed.has(packageOf(r.spec)) : !["domain", "application"].includes(layerOf(r) ?? ""));
    expect(broken.map(show), "use case 只認得介面：repository 介面放 domain/repositories.ts，其他的介面放 application/（例如 page-reader.ts）").toEqual([]);
  });

  it("infrastructure/ does not import http/, mcp/ or the assembly (services.ts, workspace.ts, boot.ts, main.ts)", () => {
    const outer = new Set(["http", "mcp", "services.ts", "workspace.ts", "boot.ts", "main.ts"]);
    const broken = refsIn("infrastructure").filter((r) => outer.has(layerOf(r) ?? ""));
    expect(broken.map(show), "infrastructure 實作 domain 與 application 的介面，不知道 HTTP").toEqual([]);
  });

  it("http/ and mcp/ go through the use cases, not infrastructure/ (but for the listed exceptions)", () => {
    // file → infrastructure module it may use, and why
    const EXCEPTIONS: Record<string, string[]> = {
      // the cross-table reads (mentions, search, the card wall) stay in SQL (CLAUDE.md「伺服器分層」); types only
      "server/src/http/app.ts": ["infrastructure/sqlite/relations", "infrastructure/sqlite/card-wall"],
      "server/src/mcp/tools.ts": ["infrastructure/sqlite/relations"],
      // the route streams the zip (application/export.ts's ZipSink) as the response
      "server/src/http/export-routes.ts": ["infrastructure/export/zip-writer"],
      // upload_image's url
      "server/src/http/mcp-routes.ts": ["infrastructure/web/safe-fetch"],
    };
    const broken = [...refsIn("http"), ...refsIn("mcp")].filter((r) => {
      if (layerOf(r) !== "infrastructure") return false;
      const module = r.target!.slice(SRC.length).replace(/\.tsx?$/, "");
      return !(EXCEPTIONS[r.file] ?? []).includes(module);
    });
    expect(broken.map(show), "route 只解析輸入、呼叫 use case；要用 infrastructure 的東西，由 services.ts 組裝好交給它").toEqual([]);
  });

  it("only the assembly opens SQLite: better-sqlite3 is imported only in db/, infrastructure/, services.ts, workspace.ts, boot.ts and cli/", () => {
    const allowed = ["db", "infrastructure", "services.ts", "workspace.ts", "boot.ts", "cli"];
    const broken = files.flatMap(importsOf).filter((r) => packageOf(r.spec) === "better-sqlite3" && r.kind !== "type"
      && !allowed.includes(r.file.slice(SRC.length).split("/")[0]!));
    expect(broken.map(show)).toEqual([]);
  });
});
