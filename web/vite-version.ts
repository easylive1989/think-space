import { execFileSync } from "node:child_process";

const WELL_FORMED = /^\d{4}\.\d{2}\.\d{2}-[0-9a-f]{7,40}$/;

/**
 * The site's version, written into the web build (vite.config.ts's __VERSION__): the commit's date in Taipei and its
 * short sha, "2026.12.08-788aed1". The Docker build has no .git (deploy.sh ships `git archive`), so deploy.sh works it
 * out the same way and passes THINK_VERSION; elsewhere it is read from git, and is "dev" without either.
 */
export function siteVersion(env: Record<string, string | undefined> = process.env, cwd = process.cwd()): string {
  const given = env.THINK_VERSION?.trim();
  if (given && WELL_FORMED.test(given)) return given;
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cd-%h", "--date=format-local:%Y.%m.%d"], {
      cwd, env: { ...process.env, TZ: "Asia/Taipei" }, stdio: ["ignore", "pipe", "ignore"],
    }).toString().trim();
    return WELL_FORMED.test(out) ? out : "dev";
  } catch {
    return "dev";
  }
}
