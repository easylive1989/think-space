import { describe, it, expect } from "vitest";
import { importsOf, packageOf, show, sourceFiles } from "../../scripts/arch/imports";

// The npm workspaces (AGENTS.md「要改這個 repo 的程式」): shared/ is used by every other one, in Node and in the
// browser; the others meet only through @think/shared and the HTTP API. Tests and e2e may reach across (to start a
// server, use a fake); the code that ships may not.

const workspaceOf = (path: string) => path.split("/")[0];
const crossing = (dir: string, allowed: string[] = []) => sourceFiles(dir).flatMap(importsOf)
  .filter((r) => r.target && workspaceOf(r.target) !== workspaceOf(r.file) && !allowed.includes(workspaceOf(r.target)!));

describe("the workspaces", () => {
  it("shared/ imports nothing from another workspace", () => {
    expect(crossing("shared/src").map(show)).toEqual([]);
  });

  it("shared/ runs in the browser too: no node: module, and no package but fractional-indexing", () => {
    const broken = sourceFiles("shared/src").flatMap(importsOf)
      .filter((r) => !r.spec.startsWith(".") && packageOf(r.spec) !== "fractional-indexing");
    expect(broken.map(show), "shared 的程式在伺服器、網頁、CLI 與試用版的 Service Worker 裡都會跑").toEqual([]);
  });

  it("web/src and cli/src reach the server only through @think/shared and the API", () => {
    expect(crossing("web/src").map(show)).toEqual([]);
    expect(crossing("cli/src").map(show)).toEqual([]);
  });

  it("server/src does not import web, cli or trial", () => {
    expect(crossing("server/src").map(show)).toEqual([]);
  });

  it("trial/src brings in only shared and server (the server's routes, services and SQL run in its Service Worker)", () => {
    expect(crossing("trial/src", ["shared", "server"]).map(show)).toEqual([]);
  });

  it("everyone imports shared as @think/shared, not by its path", () => {
    const broken = ["server/src", "web/src", "cli/src", "trial/src"].flatMap((d) => sourceFiles(d)).flatMap(importsOf)
      .filter((r) => r.target?.startsWith("shared/"));
    expect(broken.map(show)).toEqual([]);
  });
});
