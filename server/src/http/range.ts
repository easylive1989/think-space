import type { ByteRange } from "../application/ebook-files";

const MAX_DIGITS = 15;

/**
 * The one byte range a Range header asks for, within a file of `size` bytes (the end is cut to the file). undefined
 * when the header asks for nothing this server splits up (none, other units, several ranges, nonsense): the whole
 * file is then sent, as HTTP allows. "unsatisfiable" when the range starts past the end.
 */
export function parseRange(header: string | undefined, size: number): ByteRange | "unsatisfiable" | undefined {
  if (!header) return undefined;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/.exec(header);
  if (!m) return undefined;
  const [, from, to] = m as unknown as [string, string, string];
  if ((!from && !to) || from.length > MAX_DIGITS || to.length > MAX_DIGITS) return undefined;
  if (!from) {
    // the last n bytes
    const n = Number(to);
    if (n === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(from);
  if (to && Number(to) < start) return undefined;
  if (start >= size) return "unsatisfiable";
  const end = to ? Number(to) : size - 1;
  return { start, end: Math.min(end, size - 1) };
}
