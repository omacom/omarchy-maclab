import { describe, expect, test } from "vitest";
import { buildNav, find, type Listing } from "./nav";

const listing = (folders: Record<string, string[]>): Listing => new Map(Object.entries(folders));

const file = {
  sections: [
    {
      folder: "use-the-lab",
      title: "Use the lab",
      icon: "laptop",
      pages: [
        { page: "overview", title: "Overview" },
        { page: "lease", title: "Lease a Mac" },
      ],
    },
    {
      folder: "kernels",
      title: "Kernels",
      icon: "layers",
      pages: [
        { page: "available-builds", title: "Available builds" },
        { page: "boot-once", title: "Boot a kernel once" },
      ],
    },
  ],
};

const titles = (nav: ReturnType<typeof buildNav>) =>
  nav.sections.map((section) => [section.title, section.pages.map((page) => page.title)]);

describe("the nav builder", () => {
  test("gives the sections and pages in nav.json's order, under its titles", () => {
    const nav = buildNav(file, listing({ kernels: ["boot-once", "available-builds"], "use-the-lab": ["lease", "overview"] }));
    expect(titles(nav)).toEqual([
      ["Use the lab", ["Overview", "Lease a Mac"]],
      ["Kernels", ["Available builds", "Boot a kernel once"]],
    ]);
    expect(nav.sections.map((section) => section.icon)).toEqual(["laptop", "layers"]);
    expect(nav.pages.map(({ section, page }) => `${section}/${page}`)).toEqual([
      "use-the-lab/overview",
      "use-the-lab/lease",
      "kernels/available-builds",
      "kernels/boot-once",
    ]);
  });

  test("leaves out what nav.json names and the folders do not have", () => {
    const nav = buildNav(file, listing({ kernels: ["boot-once"] }));
    expect(titles(nav)).toEqual([["Kernels", ["Boot a kernel once"]]]);
  });

  test("shows what the folders have and nav.json does not name, after what it names", () => {
    const nav = buildNav(
      file,
      listing({ kernels: ["known-good-kernel", "boot-once"], hardware: ["supported-models"], "use-the-lab": ["overview"] }),
    );
    expect(titles(nav)).toEqual([
      ["Use the lab", ["Overview"]],
      ["Kernels", ["Boot a kernel once", "Known good kernel"]],
      ["Hardware", ["Supported models"]],
    ]);
  });

  test("shows the folders as they are when nav.json cannot be read", () => {
    for (const broken of [undefined, "{", { sections: "x" }, { sections: [{ folder: "../x", title: "X", pages: [] }] }]) {
      const nav = buildNav(broken, listing({ kernels: ["boot-once"], "use-the-lab": ["overview"] }));
      expect(titles(nav)).toEqual([
        ["Kernels", ["Boot once"]],
        ["Use the lab", ["Overview"]],
      ]);
    }
  });

  test("gives no section the search page's address, and no empty section", () => {
    const nav = buildNav(
      { sections: [{ folder: "search", title: "Search", pages: [{ page: "x", title: "X" }] }] },
      listing({ search: ["x"], empty: [] }),
    );
    expect(nav.sections).toEqual([]);
  });

  test("names each page's section, and the pages before and after it in reading order", () => {
    const nav = buildNav(file, listing({ kernels: ["boot-once", "available-builds"], "use-the-lab": ["lease", "overview"] }));

    const middle = find(nav, "kernels", "available-builds");
    expect(middle?.section.title).toBe("Kernels");
    expect(middle?.page.title).toBe("Available builds");
    expect(middle?.previous?.title).toBe("Lease a Mac");
    expect(middle?.next?.title).toBe("Boot a kernel once");

    expect(find(nav, "use-the-lab", "overview")?.previous).toBeUndefined();
    expect(find(nav, "kernels", "boot-once")?.next).toBeUndefined();
    expect(find(nav, "kernels", "no-such-page")).toBeUndefined();
    expect(find(nav, "no-such-section", "boot-once")).toBeUndefined();
  });
});
