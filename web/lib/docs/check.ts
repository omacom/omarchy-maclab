import { lstatSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { Element, Root, RootContent } from "hast";
import { fromHtml } from "hast-util-from-html";
import { readArticle, repository, shown, type Article } from "./article";
import { chartSchema } from "./chart";
import { maxPageBytes } from "./folder";
import { buildNav, find, isName, type Listing, navFile, reserved } from "./nav";
import { schema } from "./sanitize";

// The docs check: what a pull request's docs pages (docs/site/) must be
// before they merge. Valid HTML that holds only what the web shows; links
// that lead to a page, a heading or a file of the repository; every page in
// nav.json and nothing there that has no page; charts the schema takes; and
// nothing private. The pages are read with the web's own reader (nav.ts,
// sanitize.ts, article.ts, chart.ts), so the check and the web never
// disagree about a page. Links out of the repository are not followed: the
// check reads no network.
//
// Each problem is a line, `<file>:<line>: <what>`, the file from the root of
// the repository. No problem means the pages may merge.

type Problem = { file: string; line?: number; text: string };

// Where a page is, in the repository and among the pages.
type Page = { file: string; at?: { section: string; page: string }; html: string };

export async function checkDocs(folder: string, repositoryRoot: string): Promise<string[]> {
  const problems: Problem[] = [];
  const name = (path: string) => relative(repositoryRoot, path).split("\\").join("/");
  const say = (path: string, text: string, line?: number) => problems.push({ file: name(path), line, text });

  const top = await statOf(folder);
  if (!top) return [];
  if (!top.isDirectory()) {
    say(folder, "not a folder");
    return written(problems);
  }

  // What there is, as the web lists it, and what the web would never show.
  const listing: Listing = new Map();
  const pages: Page[] = [];
  let navText: string | undefined;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.name === "nav.json" && entry.isFile()) {
      navText = await readFile(path, "utf8");
    } else if (entry.name === "index.html" && entry.isFile()) {
      if (await fits(path, say)) pages.push({ file: path, html: await readFile(path, "utf8") });
    } else if (entry.isDirectory() && isName(entry.name) && !reserved.has(entry.name)) {
      const files: string[] = [];
      for (const inner of await readdir(path, { withFileTypes: true })) {
        const file = join(path, inner.name);
        const page = inner.name.replace(/\.html$/, "");
        if (!inner.isFile()) {
          say(file, `the web never shows it: ${inner.isDirectory() ? "a folder within a section" : "not a regular file"}`);
        } else if (!inner.name.endsWith(".html") || !isName(page)) {
          say(file, "the web never shows it: a page is <section>/<page>.html, in lower-case letters, digits and hyphens");
        } else if (await fits(file, say)) {
          files.push(page);
          pages.push({ file, at: { section: entry.name, page }, html: await readFile(file, "utf8") });
        }
      }
      listing.set(entry.name, files);
    } else {
      say(path, "the web never shows it: the docs hold nav.json, index.html and a folder a section");
    }
  }

  // The nav: every page in it, and nothing in it that has no page.
  const navFilePath = join(folder, "nav.json");
  let navJSON: unknown;
  if (navText === undefined) {
    if (listing.size > 0) say(navFilePath, "missing: it names the sections and their pages");
  } else {
    scanPrivate(navText, (line, text) => say(navFilePath, text, line));
    try {
      navJSON = JSON.parse(navText);
    } catch (error) {
      say(navFilePath, `not JSON: ${(error as Error).message}`);
    }
  }
  const named = navJSON === undefined ? undefined : navFile.safeParse(navJSON);
  if (named && !named.success) say(navFilePath, `not a nav: ${issues(named.error.issues)}`);
  const inNav = new Set<string>();
  if (named?.success) {
    for (const section of named.data.sections) {
      if (reserved.has(section.folder)) say(navFilePath, `names ${section.folder}, which is the search page's`);
      for (const { page } of section.pages) {
        const key = `${section.folder}/${page}`;
        if (inNav.has(key)) say(navFilePath, `names ${key} twice`);
        inNav.add(key);
        if (!listing.get(section.folder)?.includes(page)) say(navFilePath, `names ${key}, which has no page`);
      }
    }
  }
  for (const page of pages) {
    if (page.at && named?.success && !inNav.has(`${page.at.section}/${page.at.page}`)) {
      say(page.file, "not in nav.json, so the sidebar shows it under a name made from its file's");
    }
  }

  // Each page, read as the web reads it, and its links checked against the
  // pages there are.
  const nav = buildNav(navJSON, listing);
  const articles = new Map<string, Article>();
  for (const page of pages) articles.set(key(page.at), readArticle(page.html, page.at, ""));
  for (const page of pages) {
    const at = (text: string, line?: number) => say(page.file, text, line);
    const tree = checkHTML(page.html, at);
    checkLinks(tree, page, articles, nav, repositoryRoot, at);
    checkCharts(articles.get(key(page.at))!, at);
    scanPrivate(page.html, (line, text) => at(text, line), texts(tree));
  }

  return written(problems);
}

const key = (at?: { section: string; page: string }) => (at ? `${at.section}/${at.page}` : "");

async function statOf(path: string) {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}

async function fits(path: string, say: (path: string, text: string) => void) {
  if ((await lstat(path)).size <= maxPageBytes) return true;
  say(path, `the web never shows it: larger than ${maxPageBytes} bytes`);
  return false;
}

function written(problems: Problem[]) {
  return problems
    .map((problem, n) => ({ ...problem, n }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0) || a.n - b.n))
    .map(({ file, line, text }) => `${file}${line ? `:${line}` : ""}: ${text}`);
}

function issues(list: { path: PropertyKey[]; message: string }[]) {
  return list.map((issue) => `${issue.path.map(String).join(".") || "(top)"}: ${issue.message}`).join("; ");
}

// Elements whose end tag HTML lets a page leave out, and those that have none.
const optionalEnd = new Set(["li", "dt", "dd", "p", "rt", "rp", "optgroup", "option", "colgroup", "caption", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const voids = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const shownElements = new Set(schema.tagNames);

type Say = (text: string, line?: number) => void;

// Valid HTML: what the parser itself says is wrong, every element closed
// that HTML wants closed, no end tag that closes nothing, and no element the
// web takes out.
function checkHTML(html: string, say: Say): Root {
  const tree = fromHtml(html, {
    fragment: true,
    verbose: true,
    onerror: (message) => say(`not valid HTML: ${message.reason}`, message.line ?? undefined),
  });
  const closings = new Set<number>();
  const comments: [number, number][] = [];
  walk(tree, (node) => {
    if (node.type === "comment" && node.position) comments.push([node.position.start.offset ?? 0, node.position.end.offset ?? 0]);
    if (node.type !== "element") return;
    const line = node.position?.start.line;
    const tags = (node.data as { position?: { opening?: { start: { offset?: number } }; closing?: { start: { offset?: number } } } } | undefined)?.position;
    if (tags?.closing?.start.offset !== undefined) closings.add(tags.closing.start.offset);
    if (!shownElements.has(node.tagName)) say(`<${node.tagName}> is taken out by the web`, line);
    if (tags?.opening && !tags.closing && !voids.has(node.tagName) && !optionalEnd.has(node.tagName)) {
      say(`<${node.tagName}> is never closed`, line);
    }
  });
  for (const end of html.matchAll(/<\/([A-Za-z][^\t\n\f\r />]*)/g)) {
    const at = end.index;
    if (closings.has(at) || comments.some(([start, stop]) => at >= start && at < stop)) continue;
    say(`</${end[1].toLowerCase()}> closes nothing that is open`, lineAt(html, at));
  }
  return tree;
}

function walk(node: Root | Element, enter: (node: RootContent) => void) {
  for (const child of node.children as RootContent[]) {
    enter(child);
    if (child.type === "element") walk(child, enter);
  }
}

const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

// A link leads to a page there is, or to one of its headings, or to a file
// of the repository; one the web takes out leads nowhere. Links out of the
// repository are not followed.
function checkLinks(tree: Root, page: Page, articles: Map<string, Article>, nav: ReturnType<typeof buildNav>, repositoryRoot: string, say: Say) {
  const file = page.at ? `/docs/site/${page.at.section}/${page.at.page}.html` : "/docs/site/index.html";
  const links: { href: string; line?: number }[] = [];
  walk(tree, (node) => {
    if (node.type === "element" && node.tagName === "a" && typeof node.properties.href === "string") {
      links.push({ href: node.properties.href, line: node.position?.start.line });
    }
  });
  const headings = (at?: { section: string; page: string }) => new Set(articles.get(key(at))?.headings.map((heading) => heading.id));

  for (const { href, line } of links) {
    if (!keptByTheWeb(href)) {
      say(`a link the web takes out: ${href}`, line);
    } else if (href.startsWith("#")) {
      if (!headings(page.at).has(decode(href.slice(1)) ?? "")) say(`a link that leads nowhere: ${href}`, line);
    } else if (!/^https?:/i.test(href.trim()) && !href.startsWith("?") && href !== "") {
      if (!leadsSomewhere(shown(href, file, ""), articles, nav, repositoryRoot, headings)) say(`a link that leads nowhere: ${href}`, line);
    }
  }
}

// Whether the web keeps a link's address: the sanitiser is asked.
function keptByTheWeb(href: string) {
  const html = `<a href="${href.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">x</a>`;
  let kept = false;
  walk(readArticle(html, undefined, "").tree, (node) => {
    if (node.type === "element" && node.tagName === "a" && typeof node.properties.href === "string") kept = true;
  });
  return kept;
}

function decode(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

// Where the web sends a reader (article.ts's shown), checked: a file of the
// repository on GitHub, or a docs address.
function leadsSomewhere(
  target: string,
  articles: Map<string, Article>,
  nav: ReturnType<typeof buildNav>,
  repositoryRoot: string,
  headings: (at?: { section: string; page: string }) => Set<string>,
) {
  if (target.startsWith(`${repository}/`)) {
    const path = decode(new URL(target).pathname.slice(new URL(repository).pathname.length + 1));
    return path !== undefined && !path.split("/").includes("..") && existsIn(repositoryRoot, path);
  }
  const url = new URL(target, "https://docs.invalid");
  const parts = url.pathname.split("/").filter(Boolean).map(decode);
  const fragment = url.hash ? decode(url.hash.slice(1)) : undefined;
  if (parts.some((part) => part === undefined)) return false;
  if (parts.length === 0) return !fragment || (articles.has("") && headings(undefined).has(fragment));
  if (parts.length === 1) return !fragment && (parts[0] === "search" || nav.sections.some((section) => section.folder === parts[0]));
  if (parts.length !== 2) return false;
  const found = find(nav, parts[0]!, parts[1]!);
  if (!found) return false;
  return !fragment || headings({ section: found.page.section, page: found.page.page }).has(fragment);
}

// A file of the repository, not a link out of it.
function existsIn(root: string, path: string) {
  try {
    lstatSync(join(root, path));
    return true;
  } catch {
    return false;
  }
}

// Every chart a page holds, as the web reads it, passes the schema.
function checkCharts(article: Article, say: Say) {
  let n = 0;
  const visit = (node: Root | Element) => {
    for (const child of node.children as RootContent[]) {
      if (child.type !== "element") continue;
      if (child.tagName === "lab-chart") {
        n += 1;
        let value: unknown;
        try {
          value = JSON.parse(String(child.properties.json));
        } catch (error) {
          say(`chart ${n} is not JSON: ${(error as Error).message}`);
          continue;
        }
        const chart = chartSchema.safeParse(value);
        if (!chart.success) say(`chart ${n} is not a chart: ${issues(chart.error.issues)}`);
        continue;
      }
      visit(child);
    }
  };
  visit(article.tree);
}

// Everything of a page a reader can be given: its text and every
// attribute's value, with character references read.
function texts(tree: Root) {
  const found: { text: string; line?: number }[] = [];
  walk(tree, (node) => {
    if (node.type === "text") found.push({ text: node.value, line: node.position?.start.line });
    if (node.type !== "element") return;
    for (const value of Object.values(node.properties)) {
      for (const one of Array.isArray(value) ? value : [value]) {
        if (typeof one === "string") found.push({ text: one, line: node.position?.start.line });
      }
    }
  });
  return found;
}

// Private data, as the privacy rules for reports name it
// (cli/omarchy_m_test/privacy.py): IP and MAC addresses, e-mail addresses,
// hostnames and token-like strings. What names no one is let through: the
// loopback and documentation addresses, the lab's public names, systemd's
// user@ units, GitHub's git@github.com, and a hex string in a link's path
// (a commit's). A finding is named by its kind and first characters only.
type Finding = { kind: string; match: string; index: number };

const H = "[0-9A-Fa-f]";
const H16 = `${H}{1,4}`;
const rules: { kind: string; pattern: RegExp; allow?: (match: string, text: string, index: number) => boolean }[] = [
  {
    kind: "an IP address",
    pattern: /(?<![\w.-])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\w|\.\d)/g,
    allow: (ip) => /^(?:127\.|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(ip),
  },
  {
    kind: "an IP address",
    pattern: new RegExp(
      `(?<![\\w:.])(?:(?:${H16}:){7}${H16}|(?:${H16}(?::${H16}){0,6})?::(?:${H16}(?::${H16}){0,6})?(?<=[0-9A-Fa-f]))(?:%[\\w.-]+)?(?![\\w:])`,
      "g",
    ),
    allow: (ip) => ip === "::1" || /^2001:0?db8:/i.test(ip),
  },
  {
    kind: "a MAC address",
    pattern: new RegExp(`(?<![0-9A-Fa-f:-])${H}{2}([:-])(?:${H}{2}\\1){4,}${H}{2}(?![0-9A-Fa-f]|[:-]${H})`, "g"),
  },
  {
    kind: "an e-mail address",
    pattern: /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-]|\.[A-Za-z0-9])/g,
    allow: (address) =>
      address === "git@github.com" || /\.(service|socket|target|timer|mount|slice|scope|device|path|swap|automount)$/.test(address),
  },
  {
    kind: "a hostname",
    pattern:
      /(?<![\w.-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+(?:local|localdomain|lan|home|internal|intranet|corp|private|home\.arpa|ts\.net)(?![\w-]|\.[A-Za-z0-9])/gi,
  },
  {
    // A link to a machine by its name alone.
    kind: "a hostname",
    pattern: /(?<=\b[a-z][a-z0-9+.-]*:\/\/(?:[^/\s?#@"'<>]*@)?)[A-Za-z0-9-]+(?=[:/?#\s"'<>]|$)/gi,
    allow: (host) => host.toLowerCase() === "localhost",
  },
  {
    kind: "a token-like string",
    pattern:
      /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|sk-(?:ant-)?[A-Za-z0-9_-]{20,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|tskey-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g,
  },
  { kind: "a token-like string", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
  {
    // A long run of letters and digits mixed as a secret mixes them, or of
    // hex digits; not a commit's hex in a link's path.
    kind: "a token-like string",
    pattern: /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g,
    allow: (run, text, index) => {
      if (/^[0-9A-Fa-f]+$/.test(run)) return text[index - 1] === "/";
      return !(/[A-Z]/.test(run) && /[a-z]/.test(run) && (run.match(/\d/g)?.length ?? 0) >= 3);
    },
  },
];

export function privateData(text: string): Finding[] {
  const found: Finding[] = [];
  for (const { kind, pattern, allow } of rules) {
    for (const m of text.matchAll(pattern)) {
      if (allow?.(m[0], text, m.index)) continue;
      if (found.some((one) => one.index === m.index && one.kind === kind)) continue;
      found.push({ kind, match: m[0], index: m.index });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

// The source as written, then what it reads as: an address in character
// references is found too. Each finding is said once.
function scanPrivate(source: string, say: (line: number | undefined, text: string) => void, read: { text: string; line?: number }[] = []) {
  const said = new Set<string>();
  const tell = (finding: Finding, line?: number) => {
    if (said.has(finding.match)) return;
    said.add(finding.match);
    say(line, `${finding.kind} (${finding.match.slice(0, 3)}…)`);
  };
  for (const finding of privateData(source)) tell(finding, lineAt(source, finding.index));
  for (const { text, line } of read) for (const finding of privateData(text)) tell(finding, line);
}
