import { useEffect } from "react";

const SITE = "Think Space";
const titles: { title: string }[] = [];
const show = () => { document.title = titles.at(-1)?.title ?? SITE; };

/** the tab's title while this is on the page (null: the page under or around it says); the one opened last is shown */
export function useTitle(title: string | null): void {
  useEffect(() => {
    if (title === null) return;
    const mine = { title };
    titles.push(mine);
    show();
    return () => { titles.splice(titles.indexOf(mine), 1); show(); };
  }, [title]);
}
