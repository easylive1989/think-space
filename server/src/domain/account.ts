/**
 * Accounts (多帳號, docs/superpowers/specs/2026-11-13-multi-account-design.md): each account has a database of its own
 * and is reached by its host names; who signed in only says whether the caller owns that account.
 */

/** Paul's account: the one there was before accounts, with the database and files where they always were */
export const PRIMARY_ACCOUNT_ID = "primary";

export type AccountStatus = "active" | "disabled";

export interface Account {
  id: string;
  name: string;
  isAdmin: boolean;
  status: AccountStatus;
  /** its database (think.db) and its files (images, books, videos) */
  dbPath: string;
  filesDir: string;
  /** the host names it answers on (lower case, no port) */
  hosts: string[];
  createdAt: number;
  /** the Google account it signs in with (Task 2): Google's sub, and its email for showing; null when none */
  googleSub: string | null;
  email: string | null;
  /** when its owner last used it (at most every 10 minutes; null: not since Task 5) */
  seenAt: number | null;
  /** its own disk quota in bytes (Task 6); null: the default (DEFAULT_QUOTA_BYTES; the primary account has none) */
  quotaBytes: number | null;
  /**
   * when its database was first made (null: not yet, a new account). One made before that is not on disk and has no
   * backup to come back from is never made again empty (its data is somewhere: Paul restores it by hand)
   */
  dbMadeAt: number | null;
}

/** the parts of an account the directory keeps up itself (hosts, Google account, last seen, quota, database made) */
export type AccountBasics = Omit<Account, "hosts" | "googleSub" | "email" | "seenAt" | "quotaBytes" | "dbMadeAt">;

/** an account id goes into session tokens, R2 prefixes and folder names: letters, digits and dashes only */
export const isAccountId = (id: string): boolean => /^[A-Za-z0-9-]{1,64}$/.test(id);

/**
 * A host as the request names it ("Think.Example.com:8080", "[::1]:5173") as it is looked up: lower case, without the
 * port or a trailing dot. undefined when it is not a host name at all.
 */
export function hostnameOf(host: string | undefined): string | undefined {
  if (!host) return undefined;
  let name = host.trim().toLowerCase();
  if (name.startsWith("[")) {
    const end = name.indexOf("]");
    if (end < 0) return undefined;
    name = name.slice(0, end + 1);
  } else {
    name = name.replace(/:\d*$/, "");
  }
  name = name.replace(/\.$/, "");
  return /^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)$/.test(name) ? name : undefined;
}

/**
 * Which account a request is for, from the host it was sent to. Only active accounts answer: a disabled account's
 * host is no account at all. While the primary account has no host names of its own (PRIMARY_HOSTS not set: one
 * account, as before accounts), it answers every host no other account has (disabled ones included); once it has
 * some, any other host is no account at all.
 */
export function accountForHost(accounts: readonly Account[], host: string | undefined): Account | undefined {
  const name = hostnameOf(host);
  const owner = name === undefined ? undefined : accounts.find((a) => a.hosts.includes(name));
  if (owner) return owner.status === "active" ? owner : undefined;
  const primary = accounts.find((a) => a.id === PRIMARY_ACCOUNT_ID && a.status === "active");
  return primary && primary.hosts.length === 0 ? primary : undefined;
}
