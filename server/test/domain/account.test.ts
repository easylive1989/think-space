import { describe, it, expect } from "vitest";
import { accountForHost, hostnameOf, isAccountId, PRIMARY_ACCOUNT_ID, type Account } from "../../src/domain/account";

const account = (id: string, hosts: string[], status: Account["status"] = "active"): Account => ({
  id, name: id, isAdmin: id === PRIMARY_ACCOUNT_ID, status, dbPath: `/data/${id}.db`, filesDir: `/data/${id}`, hosts, createdAt: 1, googleSub: null, email: null,
  seenAt: null, quotaBytes: null, dbMadeAt: null,
});

describe("hostnameOf", () => {
  it("drops the port and a trailing dot, in lower case", () => {
    expect(hostnameOf("Paul.ThinkSpace.Page")).toBe("paul.thinkspace.page");
    expect(hostnameOf("localhost:5173")).toBe("localhost");
    expect(hostnameOf("bob.thinkspace.page.")).toBe("bob.thinkspace.page");
    expect(hostnameOf("127.0.0.1:8787")).toBe("127.0.0.1");
    expect(hostnameOf("[::1]:8787")).toBe("[::1]");
  });
  it("is undefined for what is not a host name", () => {
    for (const bad of [undefined, "", " ", "a b", "-bad.com", "bad-.com", "x..y", "a/b", "[::1"]) expect(hostnameOf(bad)).toBeUndefined();
  });
});

describe("isAccountId", () => {
  it("takes letters, digits and dashes only", () => {
    expect(isAccountId("primary")).toBe(true);
    expect(isAccountId("0b5c2c0e-7a1f-4f7e-9a51-3a2b1c0d9e8f")).toBe(true);
    for (const bad of ["", "a.b", "a/b", "a b", "x".repeat(65)]) expect(isAccountId(bad)).toBe(false);
  });
});

describe("accountForHost", () => {
  it("finds the account that has the host, whatever its case or port", () => {
    const accounts = [account(PRIMARY_ACCOUNT_ID, ["paul.thinkspace.page"]), account("bob", ["bob.thinkspace.page"])];
    expect(accountForHost(accounts, "BOB.thinkspace.page:443")?.id).toBe("bob");
    expect(accountForHost(accounts, "paul.thinkspace.page")?.id).toBe(PRIMARY_ACCOUNT_ID);
  });
  it("is no account for a host nobody has, once the primary account has hosts of its own", () => {
    const accounts = [account(PRIMARY_ACCOUNT_ID, ["paul.thinkspace.page"]), account("bob", ["bob.thinkspace.page"])];
    expect(accountForHost(accounts, "nobody.thinkspace.page")).toBeUndefined();
    expect(accountForHost(accounts, "127.0.0.1")).toBeUndefined();
    expect(accountForHost(accounts, undefined)).toBeUndefined();
  });
  it("is the primary account for every other host while it has none (one account, as before)", () => {
    const accounts = [account(PRIMARY_ACCOUNT_ID, []), account("bob", ["bob.thinkspace.page"])];
    expect(accountForHost(accounts, "anything.example")?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(accountForHost(accounts, "127.0.0.1:8787")?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(accountForHost(accounts, "bob.thinkspace.page")?.id).toBe("bob");
  });
  it("never answers with a disabled account", () => {
    const accounts = [account(PRIMARY_ACCOUNT_ID, ["paul.thinkspace.page"]), account("bob", ["bob.thinkspace.page"], "disabled")];
    expect(accountForHost(accounts, "bob.thinkspace.page")).toBeUndefined();
    expect(accountForHost([account(PRIMARY_ACCOUNT_ID, [], "disabled")], "localhost")).toBeUndefined();
  });
  it("does not hand a disabled account's host to the primary account, even while it takes every other host", () => {
    const accounts = [account(PRIMARY_ACCOUNT_ID, []), account("bob", ["bob.thinkspace.page"], "disabled")];
    expect(accountForHost(accounts, "bob.thinkspace.page")).toBeUndefined();
    expect(accountForHost(accounts, "other.example")?.id).toBe(PRIMARY_ACCOUNT_ID);
  });
});
