import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError } from "../api/client";
import { change } from "../shell/transition";
import { forgetShelf, serverSaid } from "../offline/shelf";
import { forgetKept } from "../ui/kept";
import { hideSplash } from "../ui/splash";

interface Auth {
  owner: boolean;
  loading: boolean;
  /** the server could not be reached as the page opened, so who is looking is not known (pages/OfflinePage.tsx) */
  offline: boolean;
  /** the trial's Service Worker answered (it says trial: true); always false off the trial */
  trial: boolean;
  /** the trial's data cannot be brought up to date: only 清空重來 is left */
  dataOld: boolean;
  login(password: string): Promise<void>;
  logout(): Promise<void>;
  /** 登出所有裝置: this one and every other */
  logoutAll(): Promise<void>;
}

/**
 * the AI keys this browser keeps go before the server hears of signing out, so they are gone even when it cannot be
 * told. Not when the session runs out, nor when another device signs every device out: the keys are no use without
 * the owner's session, and typing them in again every 30 days would be. The vault is loaded only now
 */
async function forgetAiKeys() {
  try {
    await (await import("../settings/ai-key-vault")).clearKeys();
  } catch {
    // a browser that keeps no keys has none to forget
  }
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [trial, setTrial] = useState(false);
  const [dataOld, setDataOld] = useState(false);

  useEffect(() => {
    api.me().then((m) => {
      // (before the page opens anything: what is read from now on is kept)
      serverSaid(m.owner);
      setOwner(m.owner);
      setTrial(!!m.trial); setDataOld(!!m.dataOld);
    }).catch((err) => { setOwner(false); setOffline(err instanceof ApiError && err.code === "network"); }).finally(() => setLoading(false));
  }, []);
  // signed out (here, or seen as nobody): the lists kept in memory go once the pages that drew them have
  useEffect(() => { if (!owner) forgetKept(); }, [owner]);
  // the launch screen (index.html) stays until the first real page, not a loader on a white page
  useEffect(() => { if (!loading) hideSplash(); }, [loading]);

  const value: Auth = {
    owner,
    loading,
    offline,
    trial,
    dataOld,
    async login(password) {
      await api.login(password);
      serverSaid(true);
      setOwner(true);
    },
    async logout() {
      await Promise.all([forgetAiKeys(), forgetShelf()]);
      await api.logout();
      change("area", () => setOwner(false));
    },
    async logoutAll() {
      await Promise.all([forgetAiKeys(), forgetShelf()]);
      await api.logoutAll();
      change("area", () => setOwner(false));
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * What is inside sees this page as a visitor does, whoever is signed in: a board embedded in an article
 * (embed/EmbedBoard.tsx) is read-only for its owner too. The server still answers as it would the session.
 */
export function ViewOnly({ children }: { children: ReactNode }) {
  const auth = useAuth();
  return <AuthContext.Provider value={{ ...auth, owner: false }}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth outside AuthProvider");
  return auth;
}
