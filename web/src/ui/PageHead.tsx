import type { ReactNode } from "react";

/**
 * The top of a page, the same everywhere: its name (h1) with a count in grey after it, and on the right at most a
 * button or two. On a phone the header above already says the page's name, so the h1 is there for screen readers
 * only and the row shows just what is beside it.
 */
export function PageHead({ title, count, children }: { title: ReactNode; count?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`page-head${children ? "" : " title-only"}`}>
      <h1>{title}</h1>
      {count !== undefined && count !== null && <span className="page-head-count">{count}</span>}
      {children && <div className="page-head-actions">{children}</div>}
    </div>
  );
}
