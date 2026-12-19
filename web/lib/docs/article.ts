import type { Element, Root, RootContent } from "hast";
import { toString } from "hast-util-to-string";
import { sanitize } from "./sanitize";

// A docs page made ready to show: its body cleaned (sanitize.ts), its links
// made to work where it is shown, and what the shell around it needs read
// from it.

// Where a page's links that leave the docs pages go: the repository's own
// files, on GitHub. A page in the repository that cites an ADR or the spec
// links to the Markdown file beside it, as it would on GitHub.
export const repository = "https://github.com/omacom/omarchy-maclab/blob/main";

// The folder the pages are in, in the repository.
const pagesFolder = "/docs/site/";

export type Heading = { id: string; text: string; depth: 2 | 3 };

export type Article = {
  tree: Root;
  // The text of the page's first H1, if it has one.
  title?: string;
  headings: Heading[];
  // Everything a reader can read in it, for search.
  text: string;
};

// `at` is where the page is among the pages: its section and page, or none
// for the docs' front page. `base` is the path the docs are served under:
// nothing on the Docs address, /docs elsewhere.
export function readArticle(html: string, at: { section: string; page: string } | undefined, base: string): Article {
  const tree = sanitize(html);
  const file = at ? `${pagesFolder}${at.section}/${at.page}.html` : `${pagesFolder}index.html`;
  const headings: Heading[] = [];
  const ids = new Set<string>();
  let title: string | undefined;
  let charts = 0;

  visit(tree, (node) => {
    switch (node.tagName) {
      case "h1":
        title ??= toString(node).trim();
        break;
      case "h2":
      case "h3": {
        const text = toString(node).trim();
        const id = unique(slug(text) || "section", ids);
        node.properties.id = id;
        headings.push({ id, text, depth: node.tagName === "h2" ? 2 : 3 });
        break;
      }
      case "a":
        if (typeof node.properties.href === "string") node.properties.href = shown(node.properties.href, file, base);
        break;
      case "lab-chart":
        charts += 1;
        node.properties = { json: toString(node), number: charts };
        node.children = [];
        break;
    }
  });

  return { tree, title, headings, text: readable(tree) };
}

// Where a link of the page at `file` (its path in the repository) takes a
// reader. Another page's file is that page's address; another file of the
// repository is that file on GitHub. An address with a scheme, or only a
// fragment or a query, stays as it is.
export function shown(href: string, file: string, base: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("?") || href === "") return href;
  const origin = "https://repository.invalid";
  // An address from the root is one of the docs pages'.
  const url = href.startsWith("/") ? new URL(`${pagesFolder}${href.slice(1)}`, origin) : new URL(href, origin + file);
  const after = url.search + url.hash;

  if (url.pathname.startsWith(pagesFolder)) {
    const path = url.pathname
      .slice(pagesFolder.length)
      .replace(/(^|\/)index\.html$/, "")
      .replace(/\.html$/, "")
      .replace(/\/$/, "");
    return (`${base}/${path}`.replace(/\/+$/, "") || "/") + after;
  }
  return `${repository}${url.pathname}${after}`;
}

function visit(node: Root | Element, enter: (node: Element) => void) {
  for (const child of node.children as RootContent[]) {
    if (child.type !== "element") continue;
    enter(child);
    visit(child, enter);
  }
}

// Elements within a line of text: no space is read around them.
const inline = new Set(["a", "abbr", "b", "code", "del", "em", "i", "ins", "kbd", "s", "samp", "strong", "sub", "sup", "var"]);

// What a reader reads: the text, a space between blocks, and a chart by its
// title alone.
function readable(tree: Root) {
  const parts: string[] = [];
  const read = (node: Root | Element) => {
    for (const child of node.children as RootContent[]) {
      if (child.type === "text") parts.push(child.value);
      if (child.type !== "element") continue;
      if (child.tagName === "lab-chart") {
        parts.push(" ", chartTitle(String(child.properties.json)), " ");
        continue;
      }
      const block = !inline.has(child.tagName);
      if (block) parts.push(" ");
      read(child);
      if (block) parts.push(" ");
    }
  };
  read(tree);
  return parts.join("").replace(/\s+/g, " ").trim();
}

function chartTitle(json: string) {
  try {
    const title = (JSON.parse(json) as { title?: unknown }).title;
    return typeof title === "string" ? title : "";
  } catch {
    return "";
  }
}

// "Boot times" becomes "boot-times": letters and digits of any script, and
// hyphens.
export function slug(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

function unique(id: string, ids: Set<string>) {
  let candidate = id;
  for (let n = 2; ids.has(candidate); n += 1) candidate = `${id}-${n}`;
  ids.add(candidate);
  return candidate;
}
