import { useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { ArticleListItem, FolderColor, FolderIconName, FolderRecord } from "@think/shared";
import { ARTICLE_ORDERS, buildTree, canDrop, orderDirections, topOrderMoving, type Dragged, type FolderNode } from "./folder-tree";
import { articleSort, rememberArticleSort, type ArticleSort } from "./article-order";
import { Chevron, FoldLeftIcon, FolderLook, MoreIcon, NoteIcon, PdfIcon, PlusIcon, ReloadIcon, SortIcon, WebIcon } from "./icons";
import { Menu, type MenuItem } from "../ui/Menu";
import { FolderLookDialog, type FolderLookPick } from "./FolderLookDialog";
import { MoveDialog } from "./MoveDialog";
import { useSlidingMark } from "../ui/sliding-mark";
import { draggingFiles, UPLOAD_ACCEPT } from "./doc-upload";
import { t } from "../i18n";
import { showSiteOnly } from "../trial/site-only";
import { MakeRoom } from "../ui/MakeRoom";
import { isImeKey } from "../ui/ime";

const DRAG_TYPE = "application/x-think-tree";

const storage = () => { try { return window.localStorage; } catch { return null; } };

export interface TreeActions {
  openArticle(id: string): void;
  newNote(folderId: string | null): void;
  newFolder(parentId: string | null): void;
  renameFolder(id: string, name: string): void;
  /** a new colour or icon (null: the usual one) */
  styleFolder(id: string, pick: FolderLookPick): void;
  deleteFolder(folder: FolderRecord): void;
  deleteArticle(article: ArticleListItem): void;
  /** into: a folder, or null for the top (a folder) or 未分類 (an article) */
  move(dragged: Dragged, into: string | null): void;
  /** the top folders' new order, first to last */
  orderFolders(ids: string[]): void;
  /** HTML pages and PDFs chosen or dropped: each an article of the folder (null: 未分類) */
  upload(files: File[], folderId: string | null): void;
}

/** the ⋯ of a row, shown when the row is pointed at */
const RowMenu = ({ label, items }: { label: string; items: MenuItem[] }) => (
  <Menu className="row-menu" floating label={t("reader.menuOf", { label })} items={items}><MoreIcon /></Menu>
);

const TreeIcon = ({ kind, color, icon }: { kind: "folder" | "note" | "web" | "pdf"; color?: FolderColor; icon?: FolderIconName }) => (
  <span className="tree-icon" data-kind={kind} data-color={color} data-icon={icon} aria-hidden="true">
    {kind === "folder" ? <FolderLook icon={icon} /> : kind === "note" ? <NoteIcon /> : kind === "pdf" ? <PdfIcon /> : <WebIcon />}
  </span>
);

/** a name typed in place: Enter or leaving keeps it, Escape keeps the old one */
function RenameInput({ initial, onDone }: { initial: string; onDone(name: string | null): void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name?.trim() ? name.trim() : null);
  };
  return (
    <input className="tree-rename" aria-label={t("reader.folderName")} autoFocus value={value} onFocus={(e) => e.target.select()}
      onChange={(e) => setValue(e.target.value)} onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (isImeKey(e)) return;
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") finish(null);
      }} />
  );
}

/**
 * The reader's file tree, as in Obsidian: 未分類 first, then folders nested without limit; folders open and close,
 * and folders and articles are dragged onto a folder to move them (onto 未分類 or the empty space below: out of every folder).
 */
export function FolderTree(props: {
  folders: FolderRecord[];
  articles: ArticleListItem[];
  activeId?: string;
  expanded: Set<string>;
  onToggle(id: string): void;
  /** a folder just made, shown with its name ready to type */
  renamingId: string | null;
  onRenamed(): void;
  actions: TreeActions;
  /** fetches folders and articles again (a page clipped in another tab is not pushed here); settles when done */
  onReload(): Promise<void>;
  /** hides the tree (or closes its drawer) */
  onHide?(): void;
}) {
  const { folders, actions } = props;
  const [sort, setSort] = useState<ArticleSort>(() => articleSort(storage()));
  const tree = buildTree(folders, props.articles, sort.by, sort.reversed);
  // the rows there are, for what makes room as one comes, goes or a folder opens
  const rowsOf = (n: FolderNode): string => `${n.folder.id}${props.expanded.has(n.folder.id) ? `(${n.children.map(rowsOf).join()};${n.articles.map((a) => a.id).join()})` : ""}`;
  const shownRows = `${props.expanded.has("") ? tree.unfiled.map((a) => a.id).join() : ""}|${tree.roots.map(rowsOf).join()}`;
  const pickSort = (next: ArticleSort) => { setSort(next); rememberArticleSort(storage(), next); };
  const directions = orderDirections(sort.by);
  const orderLabel = t("reader.orderAndDirection", { order: ARTICLE_ORDERS.find((o) => o.value === sort.by)!.label, direction: directions[sort.reversed ? 1 : 0] });
  const check = (on: boolean) => <span className="tree-order-check" aria-hidden="true">{on ? "✓" : ""}</span>;
  const [dropOn, setDropOn] = useState<string | null | undefined>(undefined);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [coloring, setColoring] = useState<FolderRecord | null>(null);
  // what ⋯ 移到資料夾… is moving: the way to move without dragging (a phone)
  const [moving, setMoving] = useState<{ item: Dragged; title: string; folderId?: string } | null>(null);
  const renameId = renaming ?? props.renamingId;
  const [reloading, setReloading] = useState(false);
  const reload = () => {
    if (reloading) return;
    setReloading(true);
    void props.onReload().finally(() => setReloading(false));
  };

  // ⋯ 上傳 PDF 或 HTML…: the file picker, then the files go into the folder it was opened for
  const list = useRef<HTMLUListElement>(null);
  useSlidingMark(list, ".tree-row.active");
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadInto = useRef<string | null>(null);
  const pickFiles = (folderId: string | null) => {
    uploadInto.current = folderId;
    fileInput.current?.click();
  };

  const dragStart = (dragged: Dragged) => (e: DragEvent) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dragged));
    e.dataTransfer.effectAllowed = "move";
    e.stopPropagation();
  };
  const read = (e: DragEvent): Dragged | null => {
    try { return JSON.parse(e.dataTransfer.getData(DRAG_TYPE)); } catch { return null; }
  };
  // already there: a drop on the card it sits in changes nothing, so nothing is sent
  const isIn = (dragged: Dragged, into: string | null) => (dragged.type === "article"
    ? (props.articles.find((a) => a.id === dragged.id)?.folderId ?? null) === into
    : (folders.find((f) => f.id === dragged.id)?.parentId ?? null) === into);
  // the dragged item is only readable on drop, so while dragging any target is offered and the drop decides.
  // A folder takes drops on its whole <li> (its row and everything open under it), so a top folder's white card
  // is one target; a subfolder inside it is a nearer target of its own (stopPropagation keeps the drop there).
  const dropTarget = (into: string | null) => ({
    onDragOver: (e: DragEvent) => {
      const files = !__TRIAL__ && draggingFiles(e.dataTransfer.types);
      if (!files && !e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      // files from the desktop are copied in (uploaded), not moved
      if (files) e.dataTransfer.dropEffect = "copy";
      setDropOn(into);
    },
    onDragLeave: () => setDropOn(undefined),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropOn(undefined);
      if (!__TRIAL__ && draggingFiles(e.dataTransfer.types) && e.dataTransfer.files.length > 0) {
        actions.upload([...e.dataTransfer.files], into);
        return;
      }
      const dragged = read(e);
      if (dragged && canDrop(dragged, into, folders) && !isIn(dragged, into)) actions.move(dragged, into);
    },
  });

  // the tree's one Tab stop (the arrows move it, treeKeys): the article open, else 未分類
  const stop = props.activeId && props.articles.some((a) => a.id === props.activeId) ? props.activeId : "";
  const tabStop = (id: string) => (id === stop ? 0 : -1);

  const articleRow = (a: ArticleListItem, depth: number) => (
    <li key={a.id} role="treeitem" aria-selected={a.id === props.activeId} tabIndex={tabStop(a.id)}>
      <div className={`tree-row tree-article${a.id === props.activeId ? " active" : ""}`} style={{ paddingLeft: 12 + depth * 14 }}
        draggable onDragStart={dragStart({ type: "article", id: a.id })} onClick={() => actions.openArticle(a.id)}>
        <TreeIcon kind={a.format === "pdf" ? "pdf" : a.sourceUrl ? "web" : "note"} />
        <span className="tree-name" title={a.title}>{a.title}</span>
        <RowMenu label={a.title} items={[
          { label: t("reader.moveTo"), run: () => setMoving({ item: { type: "article", id: a.id }, title: a.title, folderId: a.folderId }) },
          { label: t("ui.delete"), danger: true, run: () => actions.deleteArticle(a) },
        ]} />
      </div>
    </li>
  );

  // a top folder goes a place up or down (none past either end): the way to order them, on a phone too
  const reorder = (id: string): MenuItem[] => {
    const up = topOrderMoving(tree.roots, id, -1);
    const down = topOrderMoving(tree.roots, id, 1);
    return [
      ...(up ? [{ label: t("reader.moveUp"), run: () => actions.orderFolders(up) }] : []),
      ...(down ? [{ label: t("reader.moveDown"), run: () => actions.orderFolders(down) }] : []),
    ];
  };

  const folderRow = (node: FolderNode, depth: number): ReactNode => {
    const f = node.folder;
    const open = props.expanded.has(f.id);
    return (
      <li key={f.id} role="treeitem" aria-expanded={open} tabIndex={tabStop(f.id)} {...dropTarget(f.id)}
        className={[depth === 0 ? "tree-top" : "", dropOn === f.id ? "drop" : ""].filter(Boolean).join(" ") || undefined}>
        <div className={`tree-row tree-folder${depth === 0 ? " tree-top-row" : ""}`} style={{ paddingLeft: 4 + depth * 14 }}
          draggable={renameId !== f.id} onDragStart={dragStart({ type: "folder", id: f.id })}
          onClick={() => props.onToggle(f.id)}>
          <span className="tree-caret" aria-hidden="true"><Chevron open={open} /></span>
          <TreeIcon kind="folder" color={f.color} icon={f.icon} />
          {renameId === f.id
            ? <RenameInput initial={f.name} onDone={(name) => {
              setRenaming(null);
              props.onRenamed();
              if (name && name !== f.name) actions.renameFolder(f.id, name);
            }} />
            : <span className="tree-name" title={f.name}>{f.name}</span>}
          <RowMenu label={f.name} items={[
            { label: t("reader.newNote"), run: () => actions.newNote(f.id) },
            { label: t("reader.newFolder"), run: () => actions.newFolder(f.id) },
            __TRIAL__ ? { label: t("reader.uploadFiles"), run: () => showSiteOnly("uploadFiles"), badge: t("siteOnly.badge") } : { label: t("reader.uploadFiles"), run: () => pickFiles(f.id) },
            { label: t("reader.rename"), run: () => setRenaming(f.id) },
            { label: t("reader.look"), run: () => setColoring(f) },
            { label: t("reader.moveTo"), run: () => setMoving({ item: { type: "folder", id: f.id }, title: f.name, folderId: f.parentId }) },
            ...(depth === 0 ? reorder(f.id) : []),
            { label: t("ui.delete"), danger: true, run: () => actions.deleteFolder(f) },
          ]} />
        </div>
        {open && (node.children.length > 0 || node.articles.length > 0) && (
          <ul role="group" style={{ "--guide": `${10 + depth * 14}px` } as CSSProperties}>
            {node.children.map((c) => folderRow(c, depth + 1))}
            {node.articles.map((a) => articleRow(a, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  /**
   * The keyboard in the tree (the WAI-ARIA tree pattern): ↑ ↓ Home End move between the rows shown, → opens a folder or
   * goes into it, ← closes it or goes up to its folder, Enter or Space opens the article or the folder. Only the row with
   * the focus is a Tab stop; Tab from it reaches its ⋯.
   */
  const treeKeys = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    const item = e.target as HTMLElement;
    if (item.getAttribute("role") !== "treeitem") return; // typing a name, or on a ⋯
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    const at = rows.indexOf(item);
    const row = item.querySelector<HTMLElement>(":scope > .tree-row");
    const expanded = item.getAttribute("aria-expanded");
    const go = (to: HTMLElement | null | undefined) => {
      if (!to) return;
      for (const r of rows) r.tabIndex = -1;
      to.tabIndex = 0;
      to.focus();
    };
    switch (e.key) {
      case "ArrowDown": go(rows[at + 1]); break;
      case "ArrowUp": go(rows[at - 1]); break;
      case "Home": go(rows[0]); break;
      case "End": go(rows[rows.length - 1]); break;
      case "ArrowRight":
        if (expanded === "false") row?.click();
        else if (expanded === "true") go(item.querySelector<HTMLElement>(':scope > ul > [role="treeitem"]'));
        break;
      case "ArrowLeft":
        if (expanded === "true") row?.click();
        else go(item.parentElement?.closest<HTMLElement>('[role="treeitem"]'));
        break;
      case "Enter": case " ": row?.click(); break;
      default: return;
    }
    e.preventDefault();
  };

  return (
    <nav className="folder-tree" aria-label={t("reader.toc")}>
      <div className="tree-toolbar">
        <Menu className="tree-new" floating label={t("reader.new")} items={[
          { label: t("reader.note"), run: () => actions.newNote(null) },
          { label: t("reader.folder"), run: () => actions.newFolder(null) },
          __TRIAL__ ? { label: t("reader.uploadFiles"), run: () => showSiteOnly("uploadFiles"), badge: t("siteOnly.badge") } : { label: t("reader.uploadFiles"), run: () => pickFiles(null) },
        ]}><PlusIcon /><span>{t("reader.new")}</span><Chevron open /></Menu>
        <Menu className="tree-order" floating label={t("reader.orderOf", { order: orderLabel })} items={[
          // another order starts the usual way round (newest first, A to Z)
          ...ARTICLE_ORDERS.map((o) => ({
            label: o.label, icon: check(o.value === sort.by),
            run: () => { if (o.value !== sort.by) pickSort({ by: o.value, reversed: false }); },
          })),
          ...directions.map((label, i) => ({
            label, icon: check(sort.reversed === (i === 1)), divided: i === 0,
            run: () => pickSort({ by: sort.by, reversed: i === 1 }),
          })),
        ]}><SortIcon /></Menu>
        <button type="button" className={`tree-reload icon-button${reloading ? " spinning" : ""}`} aria-label={t("reader.refreshTree")}
          title={t("reader.refresh")} aria-busy={reloading || undefined} onClick={reload}><ReloadIcon /></button>
        {props.onHide && (
          <button type="button" className="tree-hide icon-button" aria-label={t("reader.foldToc")} title={t("reader.foldToc")} onClick={props.onHide}><FoldLeftIcon /></button>
        )}
      </div>
      {!__TRIAL__ && (
        <input ref={fileInput} type="file" hidden multiple accept={UPLOAD_ACCEPT} aria-label={t("reader.uploadFiles")}
          onChange={(e) => {
            const files = [...(e.currentTarget.files ?? [])];
            // the same file can be chosen again next time
            e.currentTarget.value = "";
            if (files.length) actions.upload(files, uploadInto.current);
          }} />
      )}
      <MakeRoom items=".tree-list .tree-row" of={shownRows} />
      <ul ref={list} role="tree" className="tree-list" onKeyDown={treeKeys}>
        <li role="treeitem" aria-expanded={props.expanded.has("")} tabIndex={tabStop("")} className={`tree-top${dropOn === null ? " drop" : ""}`}
          {...dropTarget(null)}>
          <div className="tree-row tree-folder tree-top-row tree-unfiled"
            onClick={() => props.onToggle("")}>
            <span className="tree-caret" aria-hidden="true"><Chevron open={props.expanded.has("")} /></span>
            <TreeIcon kind="folder" />
            <span className="tree-name">{t("reader.uncategorized")}</span>
          </div>
          {props.expanded.has("") && tree.unfiled.length > 0 && <ul role="group" style={{ "--guide": "10px" } as CSSProperties}>{tree.unfiled.map((a) => articleRow(a, 1))}</ul>}
        </li>
        {tree.roots.map((n) => folderRow(n, 0))}
      </ul>
      {/* the empty space below the tree takes a folder back to the top */}
      <div className={`tree-rest${dropOn === null ? " drop" : ""}`} {...dropTarget(null)} />
      {coloring && (
        <FolderLookDialog name={coloring.name} color={coloring.color} icon={coloring.icon} onClose={() => setColoring(null)}
          onPick={(pick) => {
            // the dialog stays open: a colour and an icon are picked in one visit
            const unchanged = "color" in pick ? pick.color === (coloring.color ?? null) : pick.icon === (coloring.icon ?? null);
            if (unchanged) return;
            actions.styleFolder(coloring.id, pick);
            setColoring({ ...coloring, ...("color" in pick ? { color: pick.color ?? undefined } : { icon: pick.icon ?? undefined }) });
          }} />
      )}
      {moving && (
        // a folder that is gone counts as none, as the tree shows it
        <MoveDialog moving={moving.item} title={moving.title} folders={folders}
          folderId={folders.some((f) => f.id === moving.folderId) ? moving.folderId : undefined} onClose={() => setMoving(null)}
          onMove={(into) => { setMoving(null); actions.move(moving.item, into); }} />
      )}
    </nav>
  );
}
