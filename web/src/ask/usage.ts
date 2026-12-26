import { aiModelName, type AgentJob } from "@think/shared";
import { t } from "../i18n";
import { formatCount } from "../i18n/format";

/** how long, to the second: 12 秒, 2 分 5 秒 */
function duration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 1) return t("ask.tookLess");
  return s < 60 ? t("ask.tookSeconds", { s }) : t("ask.tookMinutes", { m: Math.floor(s / 60), s: s % 60 });
}

/**
 * what an answer used, in a line under it (docs/adr/0112-ask-shows-usage.md): its model, how long it took and its
 * tokens; null when that is not known. Stopped or failed, the tokens are at least so many: the provider only says what
 * an answer used once it is whole
 */
export function usageLine(job: AgentJob): string | null {
  if (!job.used || !job.model) return null;
  const { ms, tokens } = job.used;
  const parts = [aiModelName(job.model), duration(ms)];
  if (tokens) {
    const n = { input: formatCount(tokens.input), output: formatCount(tokens.output), cached: tokens.cached ? t("ask.tokensCached", { n: formatCount(tokens.cached) }) : "" };
    parts.push(job.status === "done" ? t("ask.tokens", n) : t("ask.tokensAtLeast", n));
  }
  return parts.join(" · ");
}
