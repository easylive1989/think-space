import { accountForHost, hostnameOf, PRIMARY_ACCOUNT_ID, type Account, type AccountStatus } from "../domain/account";
import type { AccountRepository } from "../domain/repositories";

export interface AccountDirectory {
  /**
   * The primary account (Paul's), as the configuration says: its database and files where DB_PATH and FILES_DIR are,
   * and PRIMARY_HOSTS as its hosts (none: it answers every host no other account has). Made on the first start.
   */
  ensurePrimary(opts: { dbPath: string; filesDir: string; hosts: string[] }): Account;
  /** the account a request sent to this host is for; undefined: none (a 404 like anything that does not exist) */
  forHost(host: string | undefined): Account | undefined;
  get(id: string): Account | undefined;
  /** the active account that signs in with this Google account */
  forGoogle(sub: string): Account | undefined;
  /** the Google account it signs in with (null: none); one another account has is refused (it throws) */
  setGoogle(accountId: string, google: { sub: string; email: string } | null): void;
  /**
   * where Google 登入 happens (Google takes callbacks at addresses registered one by one): the primary account's first
   * host (PRIMARY_HOSTS' first); while it has none (one account, PRIMARY_HOSTS not set), the host the request came to
   */
  loginHost(requestHost: string): string | undefined;
  /** the accounts that are in use, oldest first */
  active(): Account[];
  /** every account, disabled ones too, oldest first */
  all(): Account[];
  /** a disabled account answers on no host, signs nobody in and is skipped by background work; its data stays */
  setStatus(accountId: string, status: AccountStatus): void;
  /** its database is open, made now if it was not before (Account.dbMadeAt) */
  dbMade(accountId: string): void;
  /** reads the accounts again (after another part of the server changed them) */
  reload(): void;
}

/** the accounts, kept in memory: every request looks its host up here */
export function createAccountDirectory(deps: {
  accounts: AccountRepository;
  now: () => number;
}): AccountDirectory {
  let all: Account[] = deps.accounts.all();
  /** PRIMARY_HOSTS' first host (the hosts are kept in no order) */
  let firstPrimaryHost: string | undefined;
  const reload = () => { all = deps.accounts.all(); };
  return {
    ensurePrimary({ dbPath, filesDir, hosts }) {
      const names = hosts.map((h) => {
        const name = hostnameOf(h);
        if (!name) throw new Error(`not a host name: ${h}`);
        return name;
      });
      const existing = all.find((a) => a.id === PRIMARY_ACCOUNT_ID);
      deps.accounts.save({
        id: PRIMARY_ACCOUNT_ID, name: existing?.name ?? "owner", isAdmin: true, status: "active", dbPath, filesDir,
        createdAt: existing?.createdAt ?? deps.now(),
      });
      deps.accounts.setHosts(PRIMARY_ACCOUNT_ID, names);
      firstPrimaryHost = names[0];
      reload();
      return all.find((a) => a.id === PRIMARY_ACCOUNT_ID)!;
    },
    forHost: (host) => accountForHost(all, host),
    get: (id) => all.find((a) => a.id === id),
    forGoogle: (sub) => all.find((a) => a.googleSub === sub && a.status === "active"),
    setGoogle(accountId, google) {
      deps.accounts.setGoogle(accountId, google);
      reload();
    },
    loginHost: (requestHost) => firstPrimaryHost ?? hostnameOf(requestHost),
    active: () => all.filter((a) => a.status === "active"),
    all: () => all,
    setStatus(accountId, status) {
      deps.accounts.setStatus(accountId, status);
      reload();
    },
    dbMade(accountId) {
      if (all.find((a) => a.id === accountId)?.dbMadeAt !== null) return;
      deps.accounts.markDbMade(accountId, deps.now());
      reload();
    },
    reload,
  };
}
