/**
 * The trial (try.thinkspace.page, docs/superpowers/specs/2026-11-19-trial-design.md): this same site built with
 * `vite build --mode trial`, its /api/* answered by a Service Worker from the visitor's own browser. Whether this is
 * the trial is __TRIAL__ (trial-flag.d.ts), a literal in each module, so each build leaves out the other's code.
 */

/** the build's name, the same as the Service Worker's (TRIAL_BUILD) */
export const TRIAL_BUILD: string = import.meta.env.VITE_TRIAL_BUILD ?? "dev";

/** where to learn about Think Space, from the trial */
export const LANDING_URL = "https://thinkspace.page";
