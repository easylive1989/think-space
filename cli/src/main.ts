import { parseArgs } from "node:util";
import { DraftError } from "@think/shared";
import { createApi } from "./api";
import { COMMANDS, type Command } from "./commands";
import { loadSettings } from "./config";
import { CliError, printJson, type Io } from "./io";

const TOP_HELP = `think：讀寫 Think Space 的指令列工具，給 AI 與人使用。

輸出都是 JSON（寫到 stdout）；錯誤說明寫到 stderr，exit code 非 0（衝突為 3）。
改既有的文章內文、標題或白板上的東西不會直接寫入：會變成一份提議（輸出帶 proposed），到網站看過差異並同意後才套用；
之後讀到的是含提議的內容，可以接著改。任何指令加 --yes（或設 THINK_YES=1）就直接寫入。新建的東西一律直接建立。
設定：先執行 think login，或設環境變數 THINK_URL、THINK_TOKEN。

指令：
${COMMANDS.map((c) => `  ${c.name.padEnd(c.name.length > 14 ? c.name.length + 1 : 14)} ${c.summary}`).join("\n")}

每個指令加 --help 看參數與範例，例如：think add card --help
寫入之前先 think read <space>，用 bounds 與既有元素的位置找空位，避免重疊。`;

function commandHelp(c: Command): string {
  const opts = Object.entries(c.options).map(([k, o]) => `  --${k}${o.type === "string" ? " <值>" : ""}`.padEnd(22) + o.describe);
  return [`think ${c.name}：${c.summary}`, "", `用法：${c.usage}`, ...(opts.length ? ["", "參數：", ...opts] : []),
    "", "範例：", ...c.examples.map((e) => `  ${e}`)].join("\n") + "\n";
}

/** how many words a command takes, by its usage: its <words> that are no option's value; any number with "...", or for search */
export function wordsTaken(c: Pick<Command, "name" | "usage">): number {
  if (c.name === "search" || c.usage.includes("...]")) return Infinity;
  const usage = c.usage.split("\n")[0]!.slice(c.usage.indexOf("think ")).replace(/--[a-z-]+ <[^>]*>/g, "");
  return usage.match(/<[^>]*>/g)?.length ?? 0;
}

/** what a page's title or a server's answer may hold that a terminal would act on (escape sequences): shown, never run */
const shown = (s: string, as: (ch: string) => string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, as);
const forTerminal = (io: Io): Io => ({
  ...io,
  stdout: (s) => io.stdout(shown(s, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`)),
  stderr: (s) => io.stderr(shown(s, () => "\ufffd")),
});

/** how many single-character edits turn a into b */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length]![b.length]!;
}

/**
 * Element ids may start with "-" (Excalidraw's own ids do), so the arguments are sorted out before parseArgs:
 * a declared string option always takes the next token as its value, a token that names no option is a
 * positional argument (an id), and an unknown --word close to a real option is left for parseArgs to report
 * as the typo it is.
 */
function arrangeArgs(rest: string[], options: Command["options"]): string[] {
  const opts: string[] = [];
  const positionals: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    // after a bare "--" everything is words
    if (token === "--") {
      positionals.push(...rest.slice(i + 1));
      break;
    }
    const m = /^--([A-Za-z][A-Za-z-]*)(=.*)?$/.exec(token);
    const spec = m ? options[m[1]!] : undefined;
    if (m && spec) {
      if (spec.type === "string" && m[2] === undefined && i + 1 < rest.length) opts.push(`--${m[1]}=${rest[++i]}`);
      else opts.push(token);
    } else if (m && Object.keys(options).some((name) => name.startsWith(m[1]!) || distance(name, m[1]!) <= 2)) {
      opts.push(token);
    } else {
      positionals.push(token);
    }
  }
  return [...opts, "--", ...positionals];
}

function findCommand(argv: string[]): { command: Command; rest: string[] } | null {
  const three = COMMANDS.find((c) => c.name === `${argv[0]} ${argv[1]} ${argv[2]}`);
  if (three) return { command: three, rest: argv.slice(3) };
  const two = COMMANDS.find((c) => c.name === `${argv[0]} ${argv[1]}`);
  if (two) return { command: two, rest: argv.slice(2) };
  const one = COMMANDS.find((c) => c.name === argv[0]);
  return one ? { command: one, rest: argv.slice(1) } : null;
}

/** runs one `think` command; returns the exit code */
export async function main(argv: string[], rawIo: Io): Promise<number> {
  const io = forTerminal(rawIo);
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    io.stdout(`${TOP_HELP}\n`);
    return 0;
  }
  // --yes, anywhere: write at once what would otherwise be proposed
  // (what follows a bare -- is words, never a flag)
  const flags = argv.includes("--") ? argv.indexOf("--") : argv.length;
  const yes = argv.slice(0, flags).includes("--yes");
  if (yes) argv = argv.filter((a, i) => a !== "--yes" || i >= flags);
  const found = findCommand(argv);
  if (!found) {
    io.stderr(`不認得的指令「${argv.slice(0, 2).join(" ")}」。\n\n${TOP_HELP}\n`);
    return 1;
  }
  const { command, rest } = found;
  if (rest.includes("--help") || rest.includes("-h")) {
    io.stdout(commandHelp(command));
    return 0;
  }
  try {
    let parsed: ReturnType<typeof parseArgs>;
    try {
      parsed = parseArgs({
        args: arrangeArgs(rest, command.options), allowPositionals: true, strict: true,
        options: Object.fromEntries(Object.entries(command.options).map(([k, o]) => [k, { type: o.type }])),
      });
    } catch (err) {
      throw new CliError(`${err instanceof Error ? err.message : String(err)}\n\n${commandHelp(command)}`);
    }
    const extra = parsed.positionals.slice(wordsTaken(command));
    if (extra.length) {
      throw new CliError(`多出來的參數：${extra.join(" ")}（有空白的名稱要用引號包起來）。什麼都沒有做。\n\n${commandHelp(command)}`);
    }
    const settings = { ...loadSettings(io.env), ...(yes ? { yes: true } : {}) };
    const api = createApi(io, settings);
    // what the command prints is held until it ends: a write that became a proposal says so in it
    const said: string[] = [];
    try {
      await command.run({ io: { ...io, stdout: (s) => void said.push(s) }, api, settings, positionals: parsed.positionals, values: parsed.values as Record<string, string | boolean | undefined> });
    } finally {
      const proposed = api.proposed();
      const text = said.join("");
      let out = text;
      if (proposed) {
        try {
          const value: unknown = JSON.parse(text);
          if (value && typeof value === "object" && !Array.isArray(value)) out = `${JSON.stringify({ proposed, ...value }, null, 2)}\n`;
        } catch { /* not one JSON value: printed as it is */ }
      }
      if (out) io.stdout(out);
      if (proposed) io.stderr(`還沒有寫入：已提出 ${proposed.places} 處修改的提議，到 ${proposed.url} 看過差異並同意後才會套用（加 --yes 直接寫入）。\n`);
    }
    return 0;
  } catch (err) {
    if (err instanceof CliError) {
      if (err.output !== undefined) printJson(io, err.output);
      io.stderr(`${err.message}\n`);
      return err.exitCode;
    }
    // a change the space cannot take (shared SpaceDraft): said like the CLI's own refusals
    if (err instanceof DraftError) {
      io.stderr(`${err.message}\n`);
      return 1;
    }
    io.stderr(`發生錯誤：${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}
