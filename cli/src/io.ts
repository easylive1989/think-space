export interface Io {
  env: Record<string, string | undefined>;
  stdout(s: string): void;
  stderr(s: string): void;
  readStdin(): Promise<string>;
  fetch: typeof fetch;
}

/** a failure explained to the user (in Traditional Chinese); `output` is still printed as JSON on stdout */
export class CliError extends Error {
  constructor(message: string, public exitCode = 1, public output?: unknown) {
    super(message);
  }
}

export const printJson = (io: Io, value: unknown) => io.stdout(`${JSON.stringify(value, null, 2)}\n`);
