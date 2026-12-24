import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Snippet } from "../src/search/Snippet";
import { SearchDialog } from "../src/search/SearchDialog";
import { summaryTarget, targetHref } from "../src/search/SearchResults";

const searchApi = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, search: searchApi.fn } };
});

// what was searched last is shown when the box opens again: each test starts from an empty box
import { keepSearchQuery } from "../src/shell/search-event";
function SearchPage() {
  return <SearchDialog onClose={() => {}} onOpen={() => {}} />;
}

const ok = (id: string, label: string, spaceName = "書 A") => ({ status: "ok", id, spaceId: "sa", spaceName, kind: "sticky", label });

// jsdom does not lay out, so it has no scrollIntoView
Element.prototype.scrollIntoView = () => {};
afterEach(() => { cleanup(); searchApi.fn.mockReset(); keepSearchQuery(""); });

describe("summaryTarget", () => {
  it("opens a mentioned space itself, a sticky note on the card page, and another element inside its space", () => {
    const space = { status: "ok", id: "s2", spaceId: "s2", spaceName: "書", kind: "space", label: "書" } as const;
    const card = { status: "ok", id: "c1", spaceId: "s2", spaceName: "書", kind: "sticky", label: "卡" } as const;
    expect(targetHref(summaryTarget(space))).toBe("/s/s2");
    expect(targetHref(summaryTarget(card))).toBe("/cards?card=c1");
    expect(targetHref(summaryTarget({ ...card, kind: "embed" } as never))).toBe("/s/s2?focus=c1");
    // a sticky in no board yet opens there too
    expect(targetHref(summaryTarget({ ...card, spaceName: "", placements: [] } as never))).toBe("/cards?card=c1");
  });

  it("opens a mentioned book, and a passage of it at its place", () => {
    const book = { status: "ok", id: "b1", bookId: "b1", kind: "book", label: "快思慢想", format: "pdf" } as const;
    expect(targetHref(summaryTarget(book))).toBe("/books/b1");
    expect(targetHref(summaryTarget({ ...book, id: "p1", label: "快思慢想 p.12" }))).toBe("/books/b1?at=p1");
  });
  it("looks for a highlight with nowhere to open by its words, without the … of a long one's", () => {
    const typed = { status: "ok" as const, id: "h1", kind: "highlight" as const, label: "原子習慣", color: "yellow" as const, placements: [] };
    expect(targetHref(summaryTarget({ ...typed, quote: "習慣是複利" }))).toBe(`/search?q=${encodeURIComponent("習慣是複利")}`);
    expect(targetHref(summaryTarget({ ...typed, quote: "很長的一段畫線…" }))).toBe(`/search?q=${encodeURIComponent("很長的一段畫線")}`);
  });
});

describe("Snippet", () => {
  it("highlights matches without injecting HTML", () => {
    const { container } = render(<Snippet snippet={{ text: "看<b>認知</b>偏誤", highlights: [[10, 12]] }} />);
    expect(container.querySelector("mark")!.textContent).toBe("偏誤");
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toBe("看<b>認知</b>偏誤");
  });
});

// what the search box lists (搜尋 has been the box alone since 2026-12-03, the page's results moved there as they were)
describe("search results", () => {
  it("searches as you type and lists cards with relations", async () => {
    searchApi.fn.mockResolvedValue({
      query: "認知",
      spaces: [{ id: "sa", name: "認知心理學" }],
      elements: [{
        element: { status: "ok", id: "c1", spaceId: "sa", spaceName: "書 A", kind: "sticky", label: "認知偏誤" },
        snippet: { text: "認知偏誤是什麼", highlights: [[0, 2]] },
        relations: { mentions: [ok("c2", "乙卡")], mentionedBy: [], arrows: [] },
      }],
    });
    render(<SearchPage />);
    // the same words as the header's search and the search box
    expect(screen.getByRole("searchbox", { name: "搜尋" }).getAttribute("placeholder")).toBe("搜尋白板、卡片、文章、書與畫線…");
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: "認知" } });
    await waitFor(() => expect(searchApi.fn).toHaveBeenCalledWith("認知", 30));
    await waitFor(() => expect(screen.getByText("認知偏誤")).toBeTruthy());
    expect(screen.getByText("便利貼")).toBeTruthy();
    expect(screen.getByText("書 A")).toBeTruthy();
    expect(screen.getByText("提到：")).toBeTruthy();
    expect(screen.getByRole("link", { name: "乙卡" }).getAttribute("href")).toBe("/cards?card=c2");
    expect(screen.getByRole("link", { name: "認知心理學" }).getAttribute("href")).toBe("/s/sa");
    expect(screen.getByRole("heading", { name: "白板" })).toBeTruthy();
    expect(screen.queryByText("被提到：")).toBeNull();
  });

  it("lists books found by title or author, between articles and cards", async () => {
    searchApi.fn.mockResolvedValue({
      query: "思", spaces: [], articles: [], elements: [],
      books: [{ book: { status: "ok", id: "b1", bookId: "b1", kind: "book", label: "快思慢想", format: "pdf" }, author: "康納曼" }],
    });
    render(<SearchPage />);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: "思" } });
    await waitFor(() => expect(screen.getByRole("heading", { name: "書" })).toBeTruthy());
    expect(screen.getByRole("link", { name: "快思慢想" }).getAttribute("href")).toBe("/books/b1");
    expect(screen.getByText("康納曼")).toBeTruthy();
    expect(screen.getByText("PDF")).toBeTruthy();
  });

  it("lists highlights found by their words or source, after books: where each opens, and the spaces it is in", async () => {
    const snippet = (text: string) => ({ text, highlights: [[0, 3]] as [number, number][] });
    searchApi.fn.mockResolvedValue({
      query: "系統一", spaces: [], articles: [], books: [], elements: [],
      highlights: [
        { highlight: { status: "ok", id: "h1", kind: "highlight", label: "快思慢想 p.12", color: "pink", quote: "系統一運作快速",
          doc: { kind: "book", id: "b1", format: "pdf", at: true }, placements: [{ id: "e1", spaceId: "s1", spaceName: "讀書會" }] },
          snippet: snippet("系統一運作快速") },
        { highlight: { status: "ok", id: "h2", kind: "highlight", label: "系統一不累", color: "yellow", quote: "系統一不累",
          placements: [{ id: "e2", spaceId: "s2", spaceName: "專案" }] }, snippet: snippet("系統一不累") },
      ],
    });
    render(<SearchPage />);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: "系統一" } });
    await waitFor(() => expect(screen.getByRole("heading", { name: "畫線" })).toBeTruthy());
    const [book, typed] = screen.getAllByRole("listitem");
    expect(book!.querySelector(".hit-icon")!.className).toContain("hl-pink");
    expect(within(book!).getByRole("link", { name: "快思慢想 p.12" }).getAttribute("href")).toBe("/books/b1?at=h1");
    expect(within(book!).getByText("讀書會")).toBeTruthy();
    // one typed in by hand, with no book or article: its card opens
    expect(within(typed!).getAllByRole("link", { name: "系統一不累" })[0]!.getAttribute("href")).toBe("/s/s2?focus=e2");
  });

  it("says when nothing matches", async () => {
    searchApi.fn.mockResolvedValue({ query: "xyz", spaces: [], elements: [] });
    render(<SearchPage />);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: "xyz" } });
    await waitFor(() => expect(screen.getByText("找不到符合「xyz」的內容")).toBeTruthy());
  });

  it("links a sticky result to it on the card page, and starts from the query asked for", async () => {
    keepSearchQuery("偏");
    searchApi.fn.mockResolvedValue({
      query: "偏", spaces: [],
      elements: [{ element: ok("c9", "偏見"), snippet: { text: "偏見", highlights: [[0, 1]] }, relations: { mentions: [], mentionedBy: [], arrows: [] } }],
    });
    render(<SearchPage />);
    expect((screen.getByRole("searchbox", { name: "搜尋" }) as HTMLInputElement).value).toBe("偏");
    // the name and the snippet both link to the card
    await waitFor(() => expect(screen.getAllByRole("link", { name: "偏見" }).map((a) => a.getAttribute("href")))
      .toEqual(["/cards?card=c9", "/cards?card=c9"]));
  });
});
