import { useEffect, useState, type KeyboardEvent } from "react";
import { useLocation } from "wouter";
import { ConfirmDialog } from "./ConfirmDialog";
import { inTwo } from "./confirm-words";

interface Asked { text: string; label: string; danger: boolean; answer(yes: boolean): void }
let host: ((asked: Asked | null) => void) | null = null;
let open: Asked | null = null;

/**
 * Asks before what cannot be taken back, in the site's own dialog instead of the browser's `confirm`. `label` is what the
 * button does (刪除); one question at a time, and another one is a no to the one before. Where no host is drawn (a part of
 * the site on its own) the browser asks.
 */
export function confirmFirst(text: string, label: string, { danger = true } = {}): Promise<boolean> {
  if (!host) return Promise.resolve(window.confirm(text));
  open?.answer(false);
  return new Promise((done) => {
    const asked: Asked = {
      text, label, danger,
      answer(yes) {
        if (open === asked) { open = null; host?.(null); }
        done(yes);
      },
    };
    open = asked;
    host!(asked);
  });
}

/** where the questions are drawn, once in the site */
export function ConfirmHost() {
  const [asked, setAsked] = useState<Asked | null>(null);
  useEffect(() => {
    host = setAsked;
    return () => { open?.answer(false); host = null; };
  }, []);
  // gone to another page (the browser's back): not answered
  const [path] = useLocation();
  useEffect(() => () => open?.answer(false), [path]);
  if (!asked) return null;
  const { title, body } = inTwo(asked.text, asked.label);
  // a board under it listens to the whole document
  const keep = (e: KeyboardEvent) => e.stopPropagation();
  return (
    <div onKeyDown={keep} onKeyUp={keep}>
      <ConfirmDialog key={asked.text} title={title} {...(body ? { body } : {})} confirm={asked.label} danger={asked.danger}
        onConfirm={() => asked.answer(true)} onClose={() => asked.answer(false)} />
    </div>
  );
}
