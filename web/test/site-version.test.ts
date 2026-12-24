import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { siteVersion } from "../vite-version";
import { versionLabel } from "../src/shell/version";

function repoAt(date: string) {
  const dir = mkdtempSync(join(tmpdir(), "think-version-"));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
  }).toString().trim();
  git("init", "-q");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
  return { dir, sha: git("rev-parse", "--short", "HEAD") };
}

describe("siteVersion", () => {
  it("is the commit's date in Taipei and its short sha", () => {
    // 20:30 UTC on the 8th is already the 9th in Taipei
    const { dir, sha } = repoAt("2026-12-08T20:30:00Z");
    expect(siteVersion({}, dir)).toBe(`2026.12.09-${sha}`);
  });

  it("takes THINK_VERSION (the Docker build has no .git) when it is well formed", () => {
    expect(siteVersion({ THINK_VERSION: "2026.12.08-788aed1" }, "/")).toBe("2026.12.08-788aed1");
    const { dir, sha } = repoAt("2026-12-01T01:00:00Z");
    expect(siteVersion({ THINK_VERSION: "oops" }, dir)).toBe(`2026.12.01-${sha}`);
  });

  it("is dev with no git and no THINK_VERSION", () => {
    expect(siteVersion({}, mkdtempSync(join(tmpdir(), "think-nogit-")))).toBe("dev");
  });
});

describe("versionLabel", () => {
  it("shows the date and the sha apart", () => {
    expect(versionLabel("2026.12.08-788aed1")).toBe("2026.12.08 · 788aed1");
    expect(versionLabel("dev")).toBe("dev");
  });
});
