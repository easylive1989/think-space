import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";
import type { ElementQueue } from "./element-queue";

/** changes the server refused are lost on leaving; the owner says whether that is fine */
export async function confirmLosingRefused(queue: Pick<ElementQueue<never>, "refusedChanges">): Promise<boolean> {
  const n = queue.refusedChanges();
  return n === 0 || (await confirmFirst(t("save.refusedLeave", { n }), t("ui.leave")));
}
