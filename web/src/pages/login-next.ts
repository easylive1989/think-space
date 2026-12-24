/**
 * Where the login page goes once the owner is in: the page that sent them (?next=, the Claude connector's
 * authorization page), when it is a path on this site; anywhere else is the home page, so a link cannot send a
 * fresh login off to another site.
 */
export function loginNext(search: string): string {
  const next = new URLSearchParams(search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  return next;
}
