/**
 * Tags a document may have to be taken apart. Its size does not say how much memory it needs: a parsed element takes
 * hundreds of bytes however short it is written, and a zipped book of 27 KB can hold millions, more than the server
 * has. (A worker's resourceLimits is no way out: Node may stop the whole process when one reaches its limit.)
 */
const MAX_TAGS = 500_000;

export function tooManyTags(markup: string, max = MAX_TAGS): boolean {
  let tags = 0;
  for (let i = markup.indexOf("<"); i >= 0; i = markup.indexOf("<", i + 1)) if (++tags > max) return true;
  return false;
}
