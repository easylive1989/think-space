import { useRef, type HTMLAttributes } from "react";
import { useSlidingMark } from "./sliding-mark";

/** a few choices beside each other, one of them chosen (aria-pressed or aria-selected): its paper slides to the next chosen */
export function Segmented({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const box = useRef<HTMLDivElement>(null);
  useSlidingMark(box, 'button:is([aria-pressed="true"], [aria-selected="true"])');
  return <div ref={box} className={className ? `${className} segmented` : "segmented"} {...rest} />;
}
