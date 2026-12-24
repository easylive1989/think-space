/**
 * Turns for work that runs a few at a time: `turn` resolves when one is free (in the order they were asked for), the
 * work calls `done` when it ends, which hands its turn to the next waiting
 */
export function createTurns(atOnce: number) {
  let going = 0;
  const waiting: (() => void)[] = [];
  return {
    /** `took`: the turn begins (the work is no longer waiting) */
    turn: (took: () => void) => new Promise<void>((go) => {
      const take = () => { going++; took(); go(); };
      if (going < atOnce) take();
      else waiting.push(take);
    }),
    done() {
      going--;
      waiting.shift()?.();
    },
  };
}
