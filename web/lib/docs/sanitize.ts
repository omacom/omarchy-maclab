import type { Element, ElementContent, Root } from "hast";
import { fromHtml } from "hast-util-from-html";
import { type Schema, sanitize as clean } from "hast-util-sanitize";
import { toString } from "hast-util-to-string";

// What a docs page may hold. This is the one place it is said: everything not
// named here is taken out. A page is parsed as a browser parses it (parse5),
// cleaned as a tree, and rendered from the tree as React elements, so it never
// goes back through HTML text on its way to the browser.
//
// hast-util-sanitize does the cleaning: it keeps only the elements and
// attributes it is given (an allowlist), and every key of the schema is given
// here, so none of GitHub's defaults, which it would otherwise take, applies.

// The lab's own elements. A callout: a Note or a Warning. A command, with the
// prompt it is typed at, which a reader can copy. A chart, from the JSON it
// holds (lib/docs/chart.ts).
export const labElements = ["lab-callout", "lab-code", "lab-chart"] as const;

// Taken out with everything inside them. Any other element not allowed is
// taken out too, but its text stays.
const strip = [
  "script",
  "style",
  "template",
  "noscript",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "button",
  "select",
  "textarea",
  "svg",
  "math",
  "title",
  "head",
];

export const schema: Schema = {
  allowComments: false,
  allowDoctypes: false,
  clobber: [],
  clobberPrefix: "",
  required: {},
  strip,
  tagNames: [
    "h1",
    "h2",
    "h3",
    "h4",
    "p",
    "a",
    "ul",
    "ol",
    "li",
    "dl",
    "dt",
    "dd",
    "blockquote",
    "pre",
    "code",
    "kbd",
    "samp",
    "var",
    "strong",
    "em",
    "b",
    "i",
    "s",
    "del",
    "ins",
    "sub",
    "sup",
    "abbr",
    "br",
    "hr",
    "table",
    "caption",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "details",
    "summary",
    ...labElements,
  ],
  // Attributes by element, under their names in the tree. No element keeps
  // an id, a class, a style or a handler.
  attributes: {
    a: ["href", "title"],
    abbr: ["title"],
    ol: ["start", "reversed"],
    th: ["colSpan", "rowSpan", ["scope", "row", "col", "rowgroup", "colgroup"]],
    td: ["colSpan", "rowSpan"],
    "lab-callout": [["kind", "note", "warning"]],
    "lab-code": ["prompt"],
    "lab-chart": [],
  },
  // A link is http, https or relative. A relative one that names a host is
  // taken out below.
  protocols: { href: ["http", "https"] },
  ancestors: {
    li: ["ol", "ul"],
    dt: ["dl"],
    dd: ["dl"],
    caption: ["table"],
    thead: ["table"],
    tbody: ["table"],
    tfoot: ["table"],
    tr: ["table"],
    th: ["table"],
    td: ["table"],
    summary: ["details"],
  },
};

// The page's body, as a tree that holds only what the schema allows.
export function sanitize(html: string): Root {
  const tree = clean(fromHtml(html, { fragment: true }), schema) as Root;
  tidy(tree);
  return tree;
}

function tidy(node: Root | Element) {
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (child.tagName === "a" && typeof child.properties.href === "string" && !notProtocolRelative(child.properties.href)) {
      delete child.properties.href;
    }
    // A command and a chart are text: anything inside them becomes its text.
    if (child.tagName === "lab-code" || child.tagName === "lab-chart") {
      child.children = [{ type: "text", value: toString(child) } satisfies ElementContent];
      continue;
    }
    tidy(child);
  }
}

// A browser drops tabs and newlines from an address and the spaces and
// control characters around it, and takes a backslash for a slash. An address
// that then starts with two slashes is another host's, though it names no
// scheme.
function notProtocolRelative(href: string) {
  const read = href
    .replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "")
    .replace(/[\t\n\r]/g, "")
    .replace(/\\/g, "/");
  return !read.startsWith("//");
}
