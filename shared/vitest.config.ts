import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // vitest's own default is one fewer worker than CPUs, which on CI's 2 CPUs is a single worker running every file
    // in turn; two keep both CPUs busy (each file mostly waits on imports and I/O)
    maxWorkers: Math.max(2, availableParallelism() - 1),
  },
});
