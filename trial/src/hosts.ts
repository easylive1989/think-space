/**
 * The hosts the trial's Service Worker works on, fixed when it is built (TRIAL_HOSTS). Anywhere else (the site, should
 * the trial ever be deployed to its host by mistake) it unregisters itself and takes nothing: there, /api is the
 * server's, and a write kept in the browser instead would be lost.
 */
const DEFAULT_TRIAL_HOSTS = ["try.thinkspace.page"];

export const servesHost = (hostname: string, hosts: readonly string[]) => hosts.includes(hostname.toLowerCase());

export function trialHostsFrom(value: string | undefined): string[] {
  const hosts = (value ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  return hosts.length ? hosts : DEFAULT_TRIAL_HOSTS;
}
