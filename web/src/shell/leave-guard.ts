/** for another page, or signing out (after which nothing more is saved) */
export type Leaving = "leave" | "logout";
type Guard = (why: Leaving) => Promise<boolean>;

/** what the open page says about being left (a canvas with changes not yet saved asks first) */
let guard: Guard | null = null;

/** the page's guard while it is open; returns its removal */
export function setLeaveGuard(g: Guard): () => void {
  guard = g;
  return () => { if (guard === g) guard = null; };
}

/** whether the open page may be left now */
export const mayLeave = (why: Leaving = "leave"): Promise<boolean> => (guard ? guard(why) : Promise.resolve(true));
