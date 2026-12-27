import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MakeRoom } from "../src/ui/MakeRoom";

const animate = vi.fn(() => ({ cancel() {}, onfinish: null, oncancel: null }));
/** each row is 100 tall, one under another */
function List({ ids, still }: { ids: string[]; still?: boolean }) {
  return <><MakeRoom items=".row" of={ids.join()} {...(still ? { still } : {})} /><ul>{ids.map((id) => <li key={id} className="row" data-id={id} />)}</ul></>;
}
const moved = () => animate.mock.contexts.map((el, i) => [(el as HTMLElement).dataset.id, (animate.mock.calls[i] as unknown as [Keyframe[]])[0][0]]);

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  // (the picture of what is gone is drawn in the next frame: not here)
  vi.stubGlobal("requestAnimationFrame", () => 0);
  Element.prototype.animate = animate as never;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const i = [...(this.parentElement?.children ?? [])].indexOf(this);
    return { top: i * 100, bottom: i * 100 + 100, left: 0, right: 200, width: 200, height: 100 } as DOMRect;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); animate.mockClear(); delete (Element.prototype as { animate?: unknown }).animate; });

describe("a list that makes room", () => {
  it("slides what stays, and what was taken out is gone at once", () => {
    const { rerender, container } = render(<List ids={["a", "b", "c"]} />);
    expect(animate).not.toHaveBeenCalled(); // as it is first drawn
    rerender(<List ids={["a", "c"]} />);
    expect([...container.querySelectorAll<HTMLElement>(".row")].map((r) => r.dataset.id)).toEqual(["a", "c"]);
    expect(moved()).toEqual([["c", { transform: "translate(0px, 100px)" }]]);
  });

  it("fades in what is new, and moves nothing while nothing changed or while it is typed", () => {
    const { rerender } = render(<List ids={["a", "b"]} />);
    rerender(<List ids={["a", "b"]} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<List ids={["n", "a", "b"]} />);
    expect(moved()).toEqual([["n", { opacity: 0 }], ["a", { transform: "translate(0px, -100px)" }], ["b", { transform: "translate(0px, -100px)" }]]);
    animate.mockClear();
    rerender(<List ids={["b"]} still />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("does nothing for one who asked for less motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { rerender } = render(<List ids={["a", "b"]} />);
    rerender(<List ids={["b"]} />);
    expect(animate).not.toHaveBeenCalled();
  });
});

it("an item within another moves by its own part alone", () => {
  // the group is drawn 100 further down as one comes before it: its feeds go along inside it
  const Groups = ({ ids }: { ids: string[] }) => <><MakeRoom items="li" of={ids.join()} /><ul>{ids.map((g) => <li key={g} data-id={g}><ul><li data-id={`${g}1`} /></ul></li>)}</ul></>;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = this.closest("ul > li:has(ul)") ?? this;
    const i = [...top.parentElement!.children].indexOf(top);
    return { top: i * 100, bottom: i * 100 + 100, left: 0, right: 200, width: 200, height: 100 } as DOMRect;
  });
  const { rerender } = render(<Groups ids={["a", "b"]} />);
  rerender(<Groups ids={["b"]} />);
  expect(moved()).toEqual([["b", { transform: "translate(0px, 100px)" }]]);
});
