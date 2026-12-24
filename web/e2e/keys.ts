/**
 * The keys that move the caret in an editor, on the machine the scenarios run on. macOS has its own: ⌘End and Ctrl+End
 * leave the caret where it is there, and Shift+Home selects back to the start of the whole text, not of the line.
 */
const MAC = process.platform === "darwin";

/** to the start of the whole text */
export const TO_START = MAC ? "Meta+ArrowUp" : "Control+Home";
/** to the end of the whole text */
export const TO_END = MAC ? "Meta+ArrowDown" : "Control+End";
/** selects from the caret back to the start of its line */
export const SELECT_TO_LINE_START = MAC ? "Meta+Shift+ArrowLeft" : "Shift+Home";
