import type { Metafile } from "esbuild";
export function buildTrialWorker(options?: { outDir?: string; hosts?: string[]; release?: string }): Promise<{ metafile: Metafile; sw: string; wasm: string }>;
