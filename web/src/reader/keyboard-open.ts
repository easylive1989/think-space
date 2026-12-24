/**
 * An article opened from the keyboard (the inbox's o): the page it opens puts focus on its title. Only then, so a
 * click or a fresh load shows no focus ring there.
 */
let pending = false;

export function markKeyboardOpen(): void {
  pending = true;
}

export function takeKeyboardOpen(): boolean {
  const was = pending;
  pending = false;
  return was;
}
