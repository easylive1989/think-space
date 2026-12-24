import { SpaceDraft } from "@think/shared";
import type { Api } from "./api";
import { CliError } from "./io";

/** a change to a space from the CLI: read from the server, saved back in one atomic write */
export class Draft extends SpaceDraft {
  static async load(api: Api, spaceId: string): Promise<Draft> {
    const { space, elements, revision } = await api.elements(spaceId);
    return new Draft(space, elements, revision);
  }

  /** `written`: every element saved, including ones changed along the way (an arrow's ends, a deleted frame's contents) */
  async save(api: Api): Promise<{ written: string[]; revision: number }> {
    const batch = this.batch();
    const result = await api.save(this.space.id, batch);
    if (result.conflicts.length > 0) {
      throw new CliError(
        `有 ${result.conflicts.length} 個元素在讀取之後被別人改過，沒有寫入：${result.conflicts.map((c) => c.id).join(", ")}。請先 \`think read\` 取得最新內容再改。`,
        3,
        { error: "conflict", conflicts: result.conflicts, saved: Object.keys(result.versions), revision: result.revision },
      );
    }
    return { written: [...batch.upserts.map((u) => u.id), ...batch.deletes], revision: result.revision };
  }
}
