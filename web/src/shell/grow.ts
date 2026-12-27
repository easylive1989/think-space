import { canMove } from "../ui/sliding-mark";

/**
 * A thing of a list becomes its page, and the page goes back into it (docs/adr/0116-into-and-back.md). The card says
 * which page it opens (`data-grows="/s/<id>"`), and which part of it goes along (`data-grows-part`: its title or cover);
 * the page says where that part ends up (`data-grown`). The page is seen through an opening that goes from the card to the
 * whole window (styles.css, `data-grow` on <html>), so nothing in it is stretched. The names a part is given are gone
 * once it is over: one page never has two of a name.
 */
const PART = "grown-part";
type Named = HTMLElement & { style: CSSStyleDeclaration & { viewTransitionName?: string } };

/** less of a card than this in the window is no place to grow out of */
const LEAST = 24;

const inSight = (r: DOMRect) => Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0) >= LEAST
  && Math.min(r.right, window.innerWidth) - Math.max(r.left, 0) >= LEAST;

/** the card that opens this page, where it can be seen */
export function cardOf(path: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>("[data-grows]")) {
    if (el.dataset.grows === path && inSight(el.getBoundingClientRect())) return el;
  }
  return null;
}

/** how far the card is from each edge of the window, for the opening */
export function openingOf(card: Element): string {
  const r = card.getBoundingClientRect();
  const px = (n: number) => `${Math.max(0, Math.round(n))}px`;
  return `${px(r.top)} ${px(window.innerWidth - r.right)} ${px(window.innerHeight - r.bottom)} ${px(r.left)}`;
}

export interface Growing {
  /** the page as it is now is about to be pictured */
  before(): void;
  /** the next page is drawn */
  after(): void;
  over(): void;
}

/** from `from` into `to`, or back; `back`: the card is in the page gone to */
export function growing(from: string, to: string, back: boolean): Growing {
  const root = document.documentElement;
  let part: Named | null = null;
  const name = (el: Element | null | undefined) => {
    if (part) part.style.viewTransitionName = "";
    part = (el as Named | null | undefined) ?? null;
    if (part) part.style.viewTransitionName = PART;
  };
  const grownPart = () => {
    const el = document.querySelector("[data-grown]");
    return el && inSight(el.getBoundingClientRect()) ? el : null;
  };
  const opening = (card: HTMLElement) => {
    root.style.setProperty("--grow-from", openingOf(card));
    root.dataset.grow = back ? "back" : "into";
  };
  const partOf = (el: HTMLElement | null) => (el?.matches("[data-grows-part]") ? el : el?.querySelector("[data-grows-part]"));
  let card: HTMLElement | null = null;
  return {
    before() {
      if (back) return name(grownPart());
      card = cardOf(to);
      if (!card) return;
      opening(card);
      name(partOf(card));
    },
    after() {
      if (!back) return name(part ? grownPart() : null);
      card = cardOf(from);
      if (card) opening(card);
      name(partOf(card));
    },
    over() {
      name(null);
      delete root.dataset.grow;
      root.style.removeProperty("--grow-from");
      // where the reader was: the card gone back into, for a moment
      if (back && card?.isConnected && canMove()) {
        card.animate([{ boxShadow: "0 0 0 3px var(--accent-soft)" }, { boxShadow: "0 0 0 3px transparent" }], { duration: 700, easing: "ease-out" });
      }
    },
  };
}
