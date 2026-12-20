import { expect, test } from "vitest";
import { LabFooter } from "@/components/lab-footer";
import { render } from "@/test/static-render";

test("the footer of every page of the Lab address links to the terms", () => {
  const { document } = render(<LabFooter />);
  const links = Object.fromEntries([...document.querySelectorAll("footer a")].map((a) => [a.textContent, a.getAttribute("href")]));
  expect(links.Terms).toBe("/terms");
});
