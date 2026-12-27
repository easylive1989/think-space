import { afterEach, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { useTitle } from "../src/ui/title";

afterEach(cleanup);
const Page = ({ title, children }: { title: string | null; children?: React.ReactNode }) => { useTitle(title); return <>{children}</>; };

it("the page left gives the title back to the one that stays", () => {
  const drawn = render(<Page title={null}><Page title="文章" /></Page>);
  expect(document.title).toBe("文章");
  drawn.rerender(<Page title="收件匣" />);
  expect(document.title).toBe("收件匣");
  drawn.unmount();
  expect(document.title).toBe("Think Space");
});
