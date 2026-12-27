/**
 * What a page is made of, read while the page before is still there (shell/prepare.ts), so that the next is drawn whole
 * at once. The last one asked for alone, used once, and only just read: a page always shows what the server has now.
 */
interface Ahead<T> { key: string; at: number; read: Promise<T>; data?: T }
let ahead: Ahead<unknown> | null = null;
const FRESH_MS = 3000;

/** reads it; done once it can be drawn (`then`: what else that needs, such as its editor's code) */
export function readPageAhead<T>(key: string, read: () => Promise<T>, then?: (data: T) => Promise<unknown>): Promise<void> {
  const mine: Ahead<T> = { key, at: Date.now(), read: read() };
  ahead = mine;
  return mine.read.then(async (data) => {
    await then?.(data);
    mine.data = data;
  });
}

const of = <T>(key: string) => (ahead?.key === key && Date.now() - ahead.at < FRESH_MS ? (ahead as Ahead<T>) : undefined);
/** what is there already, for a page's first drawing (which may be asked for more than once) */
export const aheadOf = <T>(key: string): T | undefined => of<T>(key)?.data;
/** the reading of it, still under way or done, instead of another; nothing is kept for the next */
export function takeAheadOf<T>(key: string): Promise<T> | undefined {
  const read = of<T>(key)?.read;
  ahead = null;
  return read;
}
