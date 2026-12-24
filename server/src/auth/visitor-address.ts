import { isIPv6 } from "node:net";

/**
 * The address a visitor is counted by, for the limits on guessing. An IPv6 visitor is given a whole /64 and could
 * guess from a new address of it every time, so the /64 is what counts; an IPv4 one on a dual-stack socket comes as
 * ::ffff:a.b.c.d and is counted by the IPv4 address. Anything that is no IPv6 address is taken as it is.
 */
export function visitorAddress(address: string): string {
  const bare = address.replace(/%.*$/, "");
  if (!isIPv6(bare)) return address;
  // the URL parser writes every spelling of an address the same way: lowercase hex groups, one "::" at most
  const [head = "", tail] = new URL(`http://[${bare}]/`).hostname.slice(1, -1).split("::");
  const before = head ? head.split(":") : [];
  const after = tail ? tail.split(":") : [];
  const groups = [...before, ...Array<string>(8 - before.length - after.length).fill("0"), ...after];
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") {
    return groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]).join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}
