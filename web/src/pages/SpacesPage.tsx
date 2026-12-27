import { useEffect, useRef, useState, type ReactNode } from "react";
import { useShortcuts } from "../shell/shortcuts";
import { PageHead } from "../ui/PageHead";
import { Link } from "wouter";
import type { SpaceGroupRecord, SpaceListItem, SpaceRecord } from "@think/shared";
import { api } from "../api/client";
import { useAuth } from "../auth/auth";
import { MoreIcon } from "../reader/icons";
import { usePageSide } from "../shell/side";
import { SideDivider } from "../shell/SideDivider";
import { TimeAgo } from "../ui/TimeAgo";
import { coverUrl } from "./book-cover";
import { BoardArt } from "./BoardArt";
import { EditSpaceDialog } from "./EditSpaceDialog";
import { GroupDialog } from "./GroupDialog";
import { shelfSections, type ShelfSection } from "./shelf-sections";
import { NewSpaceDialog } from "./NewSpaceDialog";
import { SiteHeader } from "./SiteHeader";
import { TrialBanner } from "../trial/TrialPages";
import { VisitorLanding } from "./VisitorLanding";
import { Loading } from "../ui/Loading";
import { keptOf, useKept } from "../ui/kept";
import { preloadBoard } from "../shell/preload";
import { MakeRoom } from "../ui/MakeRoom";
import { useSlidingMark } from "../ui/sliding-mark";
import { t } from "../i18n";
import { spaceKindName } from "../i18n/names";

function SpaceRow({ space, onEdit, onDragStart, onDragEnd }: {
  space: SpaceListItem; onEdit: () => void;
  /** the owner drags a space to another section to change its group */
  onDragStart?: () => void; onDragEnd?: () => void;
}) {
  return (
    <li className="space-row board-row" data-id={space.id} onDragStart={onDragStart && ((e) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(DRAG_TYPE, space.id);
      onDragStart();
    })} onDragEnd={onDragEnd}>
      <div className="board-tile">
        {/* the link's name is the space's: the thumbnail is a picture only */}
        <Link href={`/s/${encodeURIComponent(space.id)}`} className="board-link" data-grows={`/s/${encodeURIComponent(space.id)}`}
          onPointerEnter={() => preloadBoard(space.kind)} onPointerDown={() => preloadBoard(space.kind)}>
          <span className="board-thumb" aria-hidden="true">
            {space.coverFileId
              ? <img className="cover-image" src={coverUrl(space.coverFileId)} alt="" loading="lazy" decoding="async" />
              : <BoardArt id={space.id} kind={space.kind} />}
          </span>
          <span className="board-name" data-grows-part="">{space.name}</span>
        </Link>
        <div className="board-meta">
          {space.kind && <span className="board-type">{spaceKindName(space.kind)}</span>}
          {/* the space or anything on its canvas */}
          <TimeAgo at={space.editedAt} suffix={t("pages.editedSuffix")} />
        </div>
        {/* deleting lives in the edit dialog, away from a stray click on the list */}
        <button type="button" className="cover-more" aria-haspopup="dialog" aria-label={t("pages.editNamed", { name: space.name })} title={t("pages.edit")}
          onClick={onEdit}><MoreIcon /></button>
      </div>
    </li>
  );
}

/** the last tile of a section: a dashed outline that starts a new space in it */
function NewSpaceBook({ group, onClick }: { group: SpaceGroupRecord | null; onClick: () => void }) {
  return (
    <li className="space-row board-row">
      <button type="button" className="board-new" aria-haspopup="dialog" onClick={onClick}
        aria-label={group ? t("pages.newBoardIn", { name: group.name }) : t("panel.newBoard")}>
        <svg width="32" height="32" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <span aria-hidden="true">{t("panel.newBoard")}</span>
      </button>
    </li>
  );
}

const COLLAPSED_KEY = "think.shelf.collapsed";
/** marks a drag as a book from this shelf, so dragging links or files over a section is not a drop target */
const DRAG_TYPE = "application/x-think-space";

/** which sections this browser keeps folded; storage may be unavailable, and then everything is open */
function readCollapsed(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(keys: Set<string>) {
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys])); } catch { /* only a convenience */ }
}

const sectionId = (key: string) => `shelf-${key}`;

/** every section with its count; the one in view is marked, and a click scrolls to it */
function ShelfIndex({ sections, current, onJump, onNewGroup }: {
  sections: ShelfSection[]; current: string | null; onJump: (key: string) => void;
  /** the way to a new group, at the end of the list */
  onNewGroup: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  // as a row of chips the marked one may be off to the side; bring it into the row's view
  useEffect(() => {
    const ul = list.current;
    const item = ul?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!ul || !item || ul.scrollWidth <= ul.clientWidth) return;
    const left = item.offsetLeft - ul.offsetLeft;
    if (left < ul.scrollLeft || left + item.offsetWidth > ul.scrollLeft + ul.clientWidth) {
      ul.scrollTo({ left: left - 16, behavior: "smooth" });
    }
  }, [current]);
  useSlidingMark(list, '[aria-current="true"]');
  return (
    <nav className="shelf-index area-side" aria-label={t("pages.groupTree")}>
      <ul ref={list}>
        {sections.map((s) => (
          <li key={s.key}>
            <button type="button" aria-current={s.key === current ? "true" : undefined} onClick={() => onJump(s.key)}>
              <span className="shelf-index-name">{s.group?.name ?? t("reader.ungrouped")}</span>
              <span className="shelf-index-count">{s.spaces.length}</span>
            </button>
          </li>
        ))}
        <li className="shelf-index-add">
          <button type="button" aria-haspopup="dialog" aria-label={t("pages.newGroup")} onClick={onNewGroup}>{t("pages.newGroupPlus")}</button>
        </li>
      </ul>
    </nav>
  );
}

function ShelfSectionView({ section, collapsed, onToggle, onEditGroup, accepts, onDrop, hint, children }: {
  section: ShelfSection; collapsed: boolean; onToggle: () => void;
  /** under an empty section's shelf */
  hint?: string;
  onEditGroup: (group: SpaceGroupRecord) => void;
  /** a book is being dragged that this section would take (it is not already here) */
  accepts: boolean; onDrop: () => void; children: ReactNode;
}) {
  const { group } = section;
  const title = group?.name ?? t("reader.ungrouped");
  const [over, setOver] = useState(false);
  // a drag can end without a dragleave here (Safari often gives no relatedTarget); never carry the highlight over
  useEffect(() => { if (!accepts) setOver(false); }, [accepts]);
  return (
    <section id={sectionId(section.key)} className={`shelf-section${accepts && over ? " drop-target" : ""}`} aria-label={title}
      onDragOver={(e) => {
        if (!accepts || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        setOver(false);
        if (!accepts) return;
        e.preventDefault();
        onDrop();
      }}>
      <header className="shelf-section-head">
        <h2>
          <button type="button" className="shelf-toggle" aria-expanded={!collapsed} onClick={onToggle}>
            <span className="shelf-chevron" aria-hidden="true">▾</span>{title}
          </button>
        </h2>
        <span className="shelf-count">{section.spaces.length}</span>
        {group && (
          <span className="actions">
            <button aria-haspopup="dialog" onClick={() => onEditGroup(group)}>{t("pages.edit")}</button>
          </span>
        )}
      </header>
      {!collapsed && children}
      {!collapsed && hint && <p className="muted shelf-hint">{hint}</p>}
    </section>
  );
}

/** the owner's bookshelf; a visitor is sent one canvas, and finds nothing here but a word on how to open it */
export function SpacesPage() {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  return owner ? <Shelf /> : <VisitorLanding />;
}

function Shelf() {
  const [spaces, setSpaces] = useKept<SpaceListItem[] | null>("spaces", null);
  const [groups, setGroups] = useKept<SpaceGroupRecord[]>("spaces.groups", []);
  // undefined: closed; null: a new ungrouped space; a record: a new space in that group
  const [creating, setCreating] = useState<SpaceGroupRecord | null | undefined>(undefined);
  const [editing, setEditing] = useState<SpaceRecord | null>(null);
  // undefined: closed; null: a new group; a record: renaming that group
  const [groupDialog, setGroupDialog] = useState<SpaceGroupRecord | null | undefined>(undefined);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [dragging, setDragging] = useState<SpaceListItem | null>(null);
  // the section the index jumps to once it is open and laid out
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  // the index is the side column beside the ribbon
  const side = usePageSide();
  // 全站快捷鍵: n makes a board
  useShortcuts("help.spaces", [{ key: "n", label: "help.newBoard", when: creating === undefined, run: () => setCreating(null) }]);

  // a reload that started before a later change (such as a drop) must not put back what it saw
  const loads = useRef(0);
  const reload = () => {
    const seq = ++loads.current;
    const latest = <T,>(set: (v: T) => void) => (v: T) => { if (seq === loads.current) set(v); };
    // not read: what was kept stays (nothing is, once the session is over)
    return Promise.all([
      api.listSpaces().then(latest(setSpaces)).catch(() => latest(setSpaces)(keptOf<SpaceListItem[]>("spaces") ?? [])),
      api.listGroups().then(latest(setGroups)).catch(() => latest(setGroups)(keptOf<SpaceGroupRecord[]>("spaces.groups") ?? [])),
    ]);
  };
  useEffect(() => { void reload(); }, []);

  function toggle(key: string) {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    setCollapsed(next);
    writeCollapsed(next);
  }

  function jump(key: string) {
    if (collapsed.has(key)) toggle(key);
    setJumpTo(key);
    side.close();
  }
  useEffect(() => {
    if (!jumpTo) return;
    const at = document.getElementById(sectionId(jumpTo));
    at?.scrollIntoView({ behavior: "smooth", block: "start" });
    // the keyboard goes on from the section (the index may have closed over it)
    at?.querySelector<HTMLElement>(".shelf-toggle")?.focus({ preventScroll: true });
    setCurrent(jumpTo);
    setJumpTo(null);
  }, [jumpTo]);

  /** shown in its new section at once; the shelf is reloaded if the server refuses */
  async function moveTo(space: SpaceRecord, group: SpaceGroupRecord | null) {
    const groupId = group?.id ?? null;
    loads.current++;
    setSpaces((all) => all && all.map((s) => {
      if (s.id !== space.id) return s;
      const { groupId: _, ...rest } = s;
      return groupId ? { ...rest, groupId } : rest;
    }));
    try {
      await api.updateSpace(space.id, { groupId });
    } catch {
      window.alert(t("pages.moveFailed", { name: space.name, to: group ? t("pages.quotedName", { name: group.name }) : t("reader.ungrouped") }));
      void reload();
    }
  }

  const draggable = groups.length > 0;
  const list = (items: SpaceListItem[], group: SpaceGroupRecord | null) => (
    <ul className="board-list">
      {items.map((s) => (
        <SpaceRow key={s.id} space={s} onEdit={() => setEditing(s)}
          onDragStart={draggable ? () => setDragging(s) : undefined} onDragEnd={() => setDragging(null)} />
      ))}
      <NewSpaceBook group={group} onClick={() => setCreating(group)} />
    </ul>
  );
  // there is always the index, where 新增 group lives
  const sections = spaces ? shelfSections(spaces, groups) : [];
  const hint = (section: ShelfSection) => section.spaces.length > 0 ? undefined
    : section.group ? t("pages.dropBoardHere")
    : spaces?.length === 0 ? t("pages.noBoardsYet") : undefined;
  const sectionKeys = sections.map((s) => s.key).join(",");

  // marks in the index the topmost section reaching the upper part of the window
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const key = e.target.id.slice("shelf-".length);
        if (e.isIntersecting) visible.add(key); else visible.delete(key);
      }
      const first = sectionKeys.split(",").find((k) => visible.has(k));
      if (first) setCurrent(first);
    // the band below the sticky chips (narrow screens) down to 40% of the window; a section that has just
    // scrolled past the top keeps a sliver above it, which must not count
    }, { rootMargin: "-90px 0px -60% 0px" });
    for (const key of sectionKeys.split(",")) {
      const el = document.getElementById(sectionId(key));
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [sectionKeys]);

  return (
    <div className={`spaces-page ${side.className}`}>
      <SiteHeader title={t("nav.spaces")} />
      {side.open && <div className="side-backdrop" aria-hidden="true" onClick={side.dismiss} />}
      {creating !== undefined && (
        <NewSpaceDialog group={creating ?? undefined} onClose={() => setCreating(undefined)}
          onCreated={() => { setCreating(undefined); void reload(); }} />
      )}
      {editing && (
        <EditSpaceDialog space={editing} groups={groups} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void reload(); }} onDeleted={() => { setEditing(null); void reload(); }} />
      )}
      {groupDialog !== undefined && (
        <GroupDialog group={groupDialog ?? undefined} onClose={() => setGroupDialog(undefined)}
          onSaved={() => { setGroupDialog(undefined); void reload(); }}
          onDeleted={() => { setGroupDialog(undefined); void reload(); }} />
      )}
      <main className="page-main">
        {__TRIAL__ && <TrialBanner />}
        <PageHead title={t("nav.spaces")} />
        <button type="button" className="side-toggle" aria-expanded={side.open} onClick={side.toggle}>{t("reader.group")}</button>
        <ShelfIndex sections={sections} current={current} onJump={jump} onNewGroup={() => setGroupDialog(null)} />
        <SideDivider label={t("pages.resizeGroupTree")} />
        {spaces && <MakeRoom items=".board-row" of={sections.map((s) => `${s.key}:${collapsed.has(s.key) ? "" : s.spaces.map((x) => x.id).join()}`).join(";")} />}
        {spaces === null ? <Loading />
          : <div className="shelf-layout">
            <div className="shelf-sections">{sections.map((section) => (
            <ShelfSectionView key={section.key} section={section} collapsed={collapsed.has(section.key)}
              onToggle={() => toggle(section.key)} onEditGroup={setGroupDialog}
              accepts={!!dragging && (dragging.groupId ?? null) !== (section.group?.id ?? null)}
              onDrop={() => { if (dragging) void moveTo(dragging, section.group); setDragging(null); }} hint={hint(section)}>
              {list(section.spaces, section.group)}
            </ShelfSectionView>
          ))}</div>
          </div>}
      </main>
    </div>
  );
}
