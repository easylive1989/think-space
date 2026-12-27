import { Component } from "react";
import { fadeAway } from "./leaving";
import { canMove, motionMs, token } from "./sliding-mark";

interface Props {
  /** the things of the list, as a selector; one that is drawn anew elsewhere (another section) is known by its `data-id` */
  items: string;
  /** which there are, and in what order: only when this changes does anything move */
  of: string;
  /** not now (as what is typed filters it) */
  still?: boolean;
}
type Seen = Map<string | Element, { el: HTMLElement; at: DOMRect; from: Element | null }>;

/** a longer list than this is drawn as it is */
const MOST = 600;
/** more than this gone at once is another list, not a few taken out */
const FEW = 3;

const inSight = (r: DOMRect) => r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
const moving = new WeakMap<Element, Animation>();

/**
 * Put beside a list in its component: when something is taken out, put in or moved, what stays slides to its new place,
 * what is new fades in and what is gone fades out (docs/adr/0118-lists-make-room.md). Everything is where it belongs at
 * once; only how it got there is drawn. A class for getSnapshotBeforeUpdate: the one moment before the page changes when
 * where things are can be asked.
 */
export class MakeRoom extends Component<Props, object, Seen | null> {
  #seen(): Seen | null {
    const all = document.querySelectorAll<HTMLElement>(this.props.items);
    if (all.length > MOST) return null;
    const seen: Seen = new Map();
    for (const el of all) {
      if (el.closest("[data-leaving]")) continue;
      seen.set(el.dataset.id ?? el, { el, at: el.getBoundingClientRect(), from: el.parentElement });
    }
    return seen;
  }

  override getSnapshotBeforeUpdate(before: Props): Seen | null {
    return before.of === this.props.of || this.props.still || !canMove() ? null : this.#seen();
  }

  override componentDidUpdate(_: Props, __: object, was: Seen | null): void {
    if (!was?.size) return;
    for (const { el } of was.values()) moving.get(el)?.cancel();
    const now = this.#seen();
    if (!now) return;
    const timing = { duration: motionMs("--motion-move"), easing: token("--ease-move") || "ease" };
    // an item within another goes along with it already: only what it moves besides is its own
    const slid = new Map<Element, [number, number]>();
    for (const [id, { el, at }] of now) {
      const old = was.get(id)?.at;
      if (!old?.width) {
        if (inSight(at)) moving.set(el, el.animate([{ opacity: 0 }, { opacity: 1 }], timing));
        continue;
      }
      if (!inSight(at) && !inSight(old)) continue;
      const by: [number, number] = [old.left - at.left, old.top - at.top];
      slid.set(el, by);
      const within = slid.get(el.parentElement?.closest(this.props.items) ?? el);
      const [x, y] = within && within !== by ? [by[0] - within[0], by[1] - within[1]] : by;
      if (x || y) moving.set(el, el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], timing));
    }
    const gone = [...was].filter(([id, w]) => !now.has(id) && !w.el.isConnected && inSight(w.at));
    if (gone.length <= FEW) for (const [, w] of gone) fadeAway(w.el, w.at, w.from);
  }

  override render() { return null; }
}
