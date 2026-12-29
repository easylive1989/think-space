/**
 * Which scenarios a run is for, in order: those named, or all of them; `--skip=a,b` leaves some out, and `--shard=2/4` takes
 * the second of four parts, which together are every one once (CI runs the parts on a machine each). `--jobs` is schedule.ts's.
 */
export function selectScenarios(all: readonly string[], args: readonly string[]): string[] {
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const strange = args.find((a) => a.startsWith("--") && !/^--(skip|shard|jobs)=./.test(a));
  if (strange) throw new Error(`unknown option ${strange}`);
  const only = args.filter((a) => !a.startsWith("--"));
  const skip = option("skip")?.split(",") ?? [];
  const missing = [...only, ...skip].filter((n) => !all.includes(n));
  if (missing.length) throw new Error(`no such scenario: ${missing.join(", ")}`);
  const picked = all.filter((n) => (only.length === 0 || only.includes(n)) && !skip.includes(n)).sort();
  const shard = option("shard");
  if (shard === undefined) return picked;
  const [part, parts] = (/^(\d+)\/(\d+)$/.exec(shard)?.slice(1) ?? []).map(Number);
  if (!part || !parts || part > parts) throw new Error(`--shard=${shard}: it should be like 2/4`);
  return picked.filter((_, i) => i % parts === part - 1);
}
