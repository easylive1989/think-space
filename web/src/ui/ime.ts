type Key = Pick<KeyboardEvent, "isComposing" | "keyCode">;

/**
 * a key pressed while an input method (注音, 拼音, かな) is choosing its words: Enter there picks a word, it does not
 * send, search or finish anything. keyCode 229 too: Safari's confirming key comes after compositionend.
 * Every Enter handled on something typed in asks this first (web/test/ime-rules.test.ts).
 */
export function isImeKey(e: Key | { nativeEvent: Key }): boolean {
  const native = "nativeEvent" in e ? e.nativeEvent : e;
  return native.isComposing || native.keyCode === 229;
}
