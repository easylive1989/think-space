import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import type { BookPicture } from "./epub-picture";
import { DRAG_SLOP, FITTED, panBy, scrollToKeep, zoomAround, type PictureZoomState } from "./picture-gesture";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";

const iconProps = { width: 20, height: 20, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
const CloseIcon = () => <svg {...iconProps}><path d="m5 5 10 10M15 5 5 15" /></svg>;
const ActualSizeIcon = () => <svg {...iconProps}><path d="M11.5 3.5h5v5M16.5 3.5l-5 5M8.5 16.5h-5v-5M3.5 16.5l5-5" /></svg>;

type Point = { x: number; y: number };

/**
 * A picture of the book (or of an article, read), over the whole screen: as large as fits (a small one up to three times its size), with its
 * figure's caption under it. A modal <dialog>: Escape, a click or tap beside the picture, or ✕ puts it away, and the
 * book is where it was. A picture larger than the screen can be seen at its own size: a click on it (or the button)
 * shows it so, from where it was clicked, to scroll and drag about; another click fits it again. On a touch screen two
 * fingers zoom it (up to five times) and one finger moves it about.
 */
export function PictureZoom({ picture, label, onClose }: { picture: BookPicture; /** its name when it has no caption or alt (書裡的圖) */ label?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const img = useRef<HTMLImageElement>(null);
  /** the picture's own size, once loaded */
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  /** larger than it is shown fitted: it can be shown at its own size */
  const [canGrow, setCanGrow] = useState(false);
  const [actual, setActual] = useState(false);
  /** where to scroll once shown at its own size: the point clicked, as a fraction of the picture, and the pointer */
  const keep = useRef<{ fx: number; fy: number; pointer: Point } | null>(null);
  // the dialog itself has the focus (Escape and Tab start there), not ✕, which would show its ring at a click
  useEffect(() => { dialog.current?.showModal(); dialog.current?.focus(); }, []);

  // larger than it is shown once fitted (measured after the size is laid out)
  useLayoutEffect(() => {
    const el = img.current;
    if (size && el && !actual) setCanGrow(size.width > el.clientWidth + 1 || size.height > el.clientHeight + 1);
  }, [size, actual]);
  // at its own size: scrolled so that the point clicked is under the pointer
  useLayoutEffect(() => {
    const d = dialog.current, el = img.current, k = keep.current;
    keep.current = null;
    if (!actual || !d || !el || !k || !size) return;
    const box = el.getBoundingClientRect();
    const to = scrollToKeep(k.fx, k.fy, size, k.pointer, { left: box.left + d.scrollLeft, top: box.top + d.scrollTop });
    d.scrollTo(to.left, to.top);
  }, [actual, size]);

  // fingers on a touch screen zoom and move it
  const zoom = useRef<PictureZoomState>(FITTED);
  const setZoom = (z: PictureZoomState) => {
    zoom.current = z;
    if (img.current) img.current.style.transform = z === FITTED ? "" : `translate(${z.x}px, ${z.y}px) scale(${z.scale})`;
  };
  const showActual = (on: boolean, at?: { fx: number; fy: number; pointer: Point }) => {
    keep.current = on ? at ?? { fx: 0.5, fy: 0.5, pointer: { x: innerWidth / 2, y: innerHeight / 2 } } : null;
    setZoom(FITTED);
    setActual(on);
  };

  // a press that moves is not a click: with a mouse, at its own size, it drags the picture about
  const pointers = useRef(new Map<number, Point>());
  const press = useRef<{ start: Point; scroll: Point; moved: boolean } | null>(null);
  const down = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as Element).closest("button")) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = dialog.current!;
    if (pointers.current.size === 1) press.current = { start: { x: e.clientX, y: e.clientY }, scroll: { x: d.scrollLeft, y: d.scrollTop }, moved: false };
    else if (press.current) press.current.moved = true;
  };
  const move = (e: PointerEvent) => {
    const before = pointers.current.get(e.pointerId);
    const p = press.current;
    if (!before || !p) return;
    if (Math.hypot(e.clientX - p.start.x, e.clientY - p.start.y) > DRAG_SLOP) p.moved = true;
    const others = [...pointers.current.entries()].filter(([id]) => id !== e.pointerId).map(([, at]) => at);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerType === "mouse") {
      if (actual && p.moved) dialog.current!.scrollTo(p.scroll.x - (e.clientX - p.start.x), p.scroll.y - (e.clientY - p.start.y));
      return;
    }
    const el = img.current;
    if (!el || actual) return;
    const box = el.getBoundingClientRect();
    const z = zoom.current;
    const width = box.width / z.scale, height = box.height / z.scale;
    if (others.length === 1) {
      // two fingers: scaled around the point between them, and moved as it moves
      const other = others[0]!;
      const middle = { x: box.left + box.width / 2 - z.x, y: box.top + box.height / 2 - z.y };
      const was = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
      const now = { x: (e.clientX + other.x) / 2, y: (e.clientY + other.y) / 2 };
      const factor = Math.hypot(e.clientX - other.x, e.clientY - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y));
      setZoom(panBy(zoomAround(z, factor, was.x - middle.x, was.y - middle.y), now.x - was.x, now.y - was.y, width, height));
    } else if (others.length === 0) {
      setZoom(panBy(z, e.clientX - before.x, e.clientY - before.y, width, height));
    }
  };
  const up = (e: PointerEvent) => { pointers.current.delete(e.pointerId); };

  // the dialog is the whole screen: a click anywhere but on the picture, its caption or a button is beside it
  const clicked = (e: MouseEvent) => {
    const dragged = press.current?.moved ?? false;
    press.current = null;
    if (dragged) return;
    const target = e.target as Element;
    if (target.closest("button, figcaption")) return;
    if (target !== img.current) { dialog.current?.close(); return; }
    // a tap on a touch screen leaves the picture as it is: fingers zoom it
    if ((e.nativeEvent as globalThis.PointerEvent).pointerType === "touch") return;
    if (actual) showActual(false);
    else if (canGrow) {
      const box = img.current.getBoundingClientRect();
      showActual(true, { fx: (e.clientX - box.left) / box.width, fy: (e.clientY - box.top) / box.height, pointer: { x: e.clientX, y: e.clientY } });
    }
  };

  return (
    <dialog ref={dialogLeaves} className={`picture-zoom${actual ? " actual" : ""}${canGrow ? " can-grow" : ""}`} tabIndex={-1}
      aria-label={picture.caption || picture.alt || label || t("books.picture")} {...{ closedby: "any" }} onClose={onClose}
      onClick={clicked} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div className="picture-zoom-tools">
        {canGrow && (
          <button type="button" className="icon-only picture-zoom-size" aria-pressed={actual}
            aria-label={t("books.pictureActual")} title={t("books.pictureActual")} onClick={() => showActual(!actual)}><ActualSizeIcon /></button>
        )}
        <button type="button" className="icon-only" aria-label={t("ui.close")} title={t("ui.close")}
          onClick={() => dialog.current?.close()}><CloseIcon /></button>
      </div>
      <figure>
        <img ref={img} src={picture.src} alt={picture.alt} draggable={false}
          style={size ? { "--picture-ratio": size.width / size.height, "--picture-width": `${size.width}px` } as CSSProperties : undefined}
          onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth || 1, height: e.currentTarget.naturalHeight || 1 })} />
        {picture.caption && <figcaption>{picture.caption}</figcaption>}
      </figure>
    </dialog>
  );
}
