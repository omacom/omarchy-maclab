import { expect, test } from "vitest";
import { buildIndex, search, words } from "./search";

const index = buildIndex([
  {
    href: "/docs/kernels/boot-once",
    title: "Boot a kernel once",
    section: "Kernels",
    headings: ["Procedure", "Boot times"],
    text: "Try a build for one boot without changing the default kernel. Run uname -r after the restart.",
  },
  {
    href: "/docs/kernels/default-kernel",
    title: "Default kernel",
    section: "Kernels",
    headings: ["Known-good kernel"],
    text: "Each Mac returns to its Known-good kernel 6.12.8-omarchy. Boot once leaves it alone.",
  },
  {
    href: "/docs/use-the-lab/lease",
    title: "Lease a Mac",
    section: "Use the lab",
    headings: [],
    text: "A Lease holds a Mac for you. m2-max is often leased.",
  },
]);

const hrefs = (query: string) => search(index, query).map((found) => found.href);

test("finds a word from any page, wherever in the page it is", () => {
  expect(hrefs("lease")).toEqual(["/docs/use-the-lab/lease"]);
  expect(hrefs("uname")).toEqual(["/docs/kernels/boot-once"]);
  expect(hrefs("procedure")).toEqual(["/docs/kernels/boot-once"]);
  expect(hrefs("omarchy")).toEqual(["/docs/kernels/default-kernel"]);
});

test("finds a word whatever its case, and from its start", () => {
  expect(hrefs("UNAME")).toEqual(["/docs/kernels/boot-once"]);
  expect(hrefs("leas")).toEqual(["/docs/use-the-lab/lease"]);
});

test("finds names and versions whole and by their parts", () => {
  expect(hrefs("m2-max")).toEqual(["/docs/use-the-lab/lease"]);
  expect(hrefs("6.12.8")).toEqual(["/docs/kernels/default-kernel"]);
  expect(hrefs("known-good")).toEqual(["/docs/kernels/default-kernel"]);
});

test("finds only the pages with every word, the title's first", () => {
  expect(hrefs("kernel")).toEqual(["/docs/kernels/default-kernel", "/docs/kernels/boot-once"]);
  expect(hrefs("boot default")).toEqual(["/docs/kernels/boot-once", "/docs/kernels/default-kernel"]);
  expect(hrefs("boot lease")).toEqual([]);
});

test("finds nothing for nothing", () => {
  expect(hrefs("")).toEqual([]);
  expect(hrefs("  ?! ")).toEqual([]);
  expect(hrefs("zebra")).toEqual([]);
});

test("gives an excerpt around the word", () => {
  const [found] = search(index, "uname");
  expect(found).toMatchObject({ title: "Boot a kernel once", section: "Kernels" });
  expect(found.excerpt).toContain("Run uname -r after the restart.");
  expect(found.excerpt).toMatch(/^…[A-Za-z]/);
  // No word is cut at either end.
  expect(found.excerpt.slice(1).split(" ")[0]).toBe("for");
});

test("reads words in any script", () => {
  expect(words("Größe 6.12-rc1 m2_max")).toEqual(["größe", "6.12-rc1", "6", "12", "rc1", "m2_max", "m2", "max"]);
});
