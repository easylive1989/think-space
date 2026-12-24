import { join } from "node:path";
import { bytesOf, writeWhole } from "./disk";
import type { HtmlPageFiles } from "../../application/html-page-service";
import { isHtmlPageId } from "../sqlite/html-page-store";

/** 互動頁' files in one directory (FILES_DIR/pages), named <id>.html; at most 5 MB, so read whole */
export function createDiskHtmlPageFiles(dir: string): HtmlPageFiles {
  const path = (id: string) => {
    if (!isHtmlPageId(id)) throw new Error(`invalid page file ${JSON.stringify(id)}`);
    return join(dir, `${id}.html`);
  };
  return {
    save: async (id, data) => writeWhole(path(id), data),
    read: async (id) => (isHtmlPageId(id) ? bytesOf(path(id)) : undefined),
  };
}
