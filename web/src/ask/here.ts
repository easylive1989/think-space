/** what the page under 問 AI's dialog shows: an article in the inbox is not found by a lookup, so it says so */
export interface Here {
  id: string;
  inbox?: true;
  /** an article in 文件 or a board: its page may lend it to the dialog (AI may propose changes to it) */
  lends?: true;
}
