/**
 * foliate-js has no types of its own: the parts of its epubcfi.js the server uses (epub-text.ts), as they are in the
 * pinned version the reader uses (1.0.1). A new version means reading these again, and running the e2e.
 */
declare module "foliate-js/epubcfi.js" {
  /** the CFIs of elements that share a parent (an OPF's spine itemrefs), in their order */
  export function fromElements(elements: unknown[]): string[];
  /** a DOM range's CFI inside its document (no package step); the range needs its containers, offsets and `collapsed` */
  export function fromRange(range: unknown): string;
  /** CFIs joined with "!": a spine item's, then the place inside its document */
  export function joinIndir(...cfis: (string | undefined)[]): string;
}
