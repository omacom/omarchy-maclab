import { z } from "zod";

// The sidebar: the folders of the docs pages, one section a folder and one
// page an HTML file in it (`<section>/<page>.html`), in the order and under
// the titles nav.json gives. nav.json names what is there; the folders say
// what there is. So a page it names that has no file is left out, and a file
// it does not name still shows, after the ones it names, under a title made
// from its name.

export const icons = ["laptop", "layers", "package", "cpu", "book"] as const;

const name = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);

export const navFile = z
  .object({
    sections: z.array(
      z
        .object({
          folder: name,
          title: z.string().min(1),
          icon: z.enum(icons).optional(),
          pages: z.array(z.object({ page: name, title: z.string().min(1) }).strict()),
        })
        .strict(),
    ),
  })
  .strict();

export type NavFile = z.infer<typeof navFile>;

// The files there are: each folder's name and the names of its pages, without
// ".html".
export type Listing = Map<string, string[]>;

export type NavPage = { section: string; page: string; title: string };
export type NavSection = { folder: string; title: string; icon?: (typeof icons)[number]; pages: NavPage[] };
export type Nav = { sections: NavSection[]; pages: NavPage[] };

// A name that is a page's or a folder's: a path never takes any other.
export const isName = (value: string) => name.safeParse(value).success;

// The folder the search page is at; no section can have it.
export const reserved = new Set(["search"]);

export function buildNav(file: unknown, listing: Listing): Nav {
  const given = navFile.safeParse(file);
  const named = given.success ? given.data.sections : [];
  const sections: NavSection[] = [];
  const seen = new Set<string>();

  for (const section of named) {
    const files = listing.get(section.folder);
    if (!files || seen.has(section.folder) || reserved.has(section.folder)) continue;
    seen.add(section.folder);
    const pages: NavPage[] = [];
    const listed = new Set<string>();
    for (const { page, title } of section.pages) {
      if (!files.includes(page) || listed.has(page)) continue;
      listed.add(page);
      pages.push({ section: section.folder, page, title });
    }
    for (const page of [...files].sort()) {
      if (!listed.has(page)) pages.push({ section: section.folder, page, title: titleFrom(page) });
    }
    if (pages.length > 0) sections.push({ folder: section.folder, title: section.title, icon: section.icon, pages });
  }

  for (const folder of [...listing.keys()].sort()) {
    if (seen.has(folder) || reserved.has(folder)) continue;
    const pages = [...(listing.get(folder) ?? [])].sort().map((page) => ({ section: folder, page, title: titleFrom(page) }));
    if (pages.length > 0) sections.push({ folder, title: titleFrom(folder), pages });
  }

  return { sections, pages: sections.flatMap((section) => section.pages) };
}

// "boot-once" is shown as "Boot once".
export function titleFrom(name: string) {
  const words = name.replace(/-+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function find(nav: Nav, section: string, page: string) {
  const at = nav.pages.findIndex((entry) => entry.section === section && entry.page === page);
  if (at < 0) return undefined;
  return {
    page: nav.pages[at],
    section: nav.sections.find((entry) => entry.folder === section)!,
    previous: nav.pages[at - 1],
    next: nav.pages[at + 1],
  };
}

// What a docs address names, from the path's segments after the docs' base:
// the front page, a section (whose first page it opens), a page, or nothing,
// which is not found. The proxy asks it before the page renders, so that a
// page the docs do not have is answered as not found from the start.
export type DocsAt = { kind: "front" } | { kind: "section"; section: NavSection } | { kind: "page"; found: NonNullable<ReturnType<typeof find>> };

export function docsAt(nav: Nav, slug: string[]): DocsAt | undefined {
  if (slug.length === 0) return { kind: "front" };
  if (slug.length === 1) {
    const section = nav.sections.find((entry) => entry.folder === slug[0]);
    return section ? { kind: "section", section } : undefined;
  }
  const found = slug.length === 2 ? find(nav, slug[0], slug[1]) : undefined;
  return found ? { kind: "page", found } : undefined;
}
