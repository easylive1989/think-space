/** todos were added somewhere other than the list (a review's end): the inbox under the dialog reads its list again */
const listeners = new Set<() => void>();

export const todosChanged = (): void => { for (const l of listeners) l(); };

export function onTodosChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
