import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { COMMANDS } from "../src/commands";

const ROOT = resolve(import.meta.dirname, "../..");
const SKILLS = join(ROOT, "skills");
const OWN_DIR = join(ROOT, ".claude/skills");
/** the project's own skills for Claude Code working on this repository (not for the CLI); no third-party skills are kept */
const OWN = ["think-space-ui", "think-space-web"];
const EXPECTED = ["think-space", "think-space-figures", "think-space-markdown", "think-space-organize", "think-space-research", "think-space-svg", "think-space-translate"];

function frontmatter(md: string): Record<string, string> {
  const m = md.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return {};
  return Object.fromEntries(m[1]!.split("\n").map((l) => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map((x) => [x![1]!, x![2]!.trim()]));
}

/** every `think <command>` a document tells an AI to run must exist */
function unknownCommands(md: string): string[] {
  const names = new Set(COMMANDS.map((c) => c.name));
  const unknown: string[] = [];
  for (const m of md.matchAll(/\bthink ((?:space|add|group|folder|article|feed|inbox|card) [a-z]+|[a-z][a-z-]*)/g)) {
    const cmd = m[1]!;
    // the start of a longer one (think article translation set) counts
    const known = names.has(cmd) || names.has(cmd.split(" ")[0]!) || [...names].some((name) => name.startsWith(`${cmd} `));
    if (!known) unknown.push(cmd);
  }
  return unknown;
}

describe("skills and docs for AI agents", () => {
  it("every skill has a name, a description and mentions only commands the CLI has", () => {
    expect(readdirSync(SKILLS).sort()).toEqual(EXPECTED);
    for (const dir of EXPECTED) {
      const md = readFileSync(join(SKILLS, dir, "SKILL.md"), "utf8");
      const fm = frontmatter(md);
      expect(fm.name, dir).toBe(dir);
      expect((fm.description ?? "").length, dir).toBeGreaterThan(40);
      expect(unknownCommands(md), dir).toEqual([]);
    }
  });

  it("the project's own skills have a name and a description, and nothing else is kept beside them", () => {
    expect(readdirSync(OWN_DIR).sort()).toEqual(OWN);
    for (const dir of OWN) {
      const fm = frontmatter(readFileSync(join(OWN_DIR, dir, "SKILL.md"), "utf8"));
      expect(fm.name, dir).toBe(dir);
      expect((fm.description ?? "").length, dir).toBeGreaterThan(40);
    }
  });

  it("the entry docs for other agents exist and mention only real commands", () => {
    for (const file of ["AGENTS.md", "docs/cli.md"]) {
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      expect(unknownCommands(readFileSync(join(ROOT, file), "utf8")), file).toEqual([]);
    }
  });

  it("links the skills for Claude Code and Codex, leaves others' alone, and removes only its own links", () => {
    const home = mkdtempSync(join(tmpdir(), "think-skills-home-"));
    mkdirSync(join(home, ".agents/skills/think-space"), { recursive: true });
    // a link left from a skill this repo no longer has (the figure skills) is cleaned up; one into elsewhere is not
    mkdirSync(join(home, ".claude/skills"), { recursive: true });
    symlinkSync(join(OWN_DIR, "anatomy"), join(home, ".claude/skills/anatomy"));
    symlinkSync(join(home, "nowhere"), join(home, ".claude/skills/someone-elses"));
    const run = (...args: string[]) =>
      execFileSync("bash", [join(ROOT, "cli/scripts/link-skills.sh"), ...args], { env: { ...process.env, HOME: home }, stdio: "pipe" });
    run();
    for (const dir of [".claude/skills", ".agents/skills"]) {
      expect(readlinkSync(join(home, dir, "think-space-research")), dir).toBe(join(SKILLS, "think-space-research"));
      expect(existsSync(join(home, dir, "think-space-ui")), dir).toBe(false);
    }
    expect(readdirSync(join(home, ".claude/skills"))).not.toContain("anatomy");
    expect(lstatSync(join(home, ".agents/skills/think-space")).isSymbolicLink()).toBe(false);
    run();
    run("--remove");
    expect(readdirSync(join(home, ".claude/skills"))).toEqual(["someone-elses"]);
    expect(readdirSync(join(home, ".agents/skills"))).toEqual(["think-space"]);
  });
});
