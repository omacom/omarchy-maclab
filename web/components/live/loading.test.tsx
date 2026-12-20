import { expect, test } from "vitest";
import { PageLoading } from "@/components/live/loading";
import { axeViolations, render } from "@/test/static-render";

test("a page that waits for labd says it is loading, under its own title", async () => {
  const { document, window } = render(<PageLoading title="Status" />);
  expect(document.querySelector("h1")?.textContent).toBe("Status");
  expect(document.querySelector("[aria-busy=true]")?.textContent).toBe("Loading…");
  expect(await axeViolations(window)).toEqual([]);
});
