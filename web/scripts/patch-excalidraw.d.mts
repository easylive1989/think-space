export interface Patch { file: string; what: string; needs: string; from: string; to: string }
export const VERSION: string;
export const PATCHES: Patch[];
export function findExcalidraw(from: string): string | undefined;
export function unpatched(root: string): string[];
export function patchExcalidraw(root: string): number;
