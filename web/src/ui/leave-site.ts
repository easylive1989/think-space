/** Sends the browser to another page by a full load (a server route or another site), not through the router.
 *  Its own module so a test can stand in for it: jsdom's `location.assign` cannot be replaced. */
export function leaveTo(url: string, from: Window = window): void {
  from.location.assign(url);
}
