import { describe, it, expect } from "vitest";
import { isPublicAddress } from "../src/infrastructure/web/address";

describe("isPublicAddress", () => {
  it("lets public addresses through", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "140.112.8.116", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
  });

  it("refuses loopback, private, link-local and reserved addresses", () => {
    for (const ip of [
      "127.0.0.1", "127.9.9.9", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
      "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "192.0.0.8", "198.18.0.1", "240.0.0.1",
      "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1",
      "::ffff:7f00:1", "::7f00:1", "::127.0.0.1", "::ffff:0:7f00:1", "64:ff9b::7f00:1", "2001:db8::1", "2002:7f00:1::", "2002:a9fe:a9fe::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "not an ip",
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
});
