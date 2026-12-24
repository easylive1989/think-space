/* a mind map's actions are shared with the server's AI 生成 and the Claude connector (shared/src/mind-ops.ts) */
export {
  addChild, addSibling, branchIds, invert, isUnder, moveBranch, pasteOutline, removeBranches, setColor, setFolded, setLayout, setText,
  shiftBranch, topmost, type MindChange as Change,
} from "@think/shared";
