import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { Element, Root, RootContent } from "hast";
import { fromHtml } from "hast-util-from-html";
import { docsHost } from "./address";
import { readArticle, repository, shown, type Article } from "./article";
import { chartSchema } from "./chart";
import { maxPageBytes } from "./folder";
import { buildNav, find, isName, type Listing, type Nav, navFile, reserved } from "./nav";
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
  let files = 0;
  let bytes = 0;
  const count = async (path: string) => {
    files += 1;
    bytes += (await lstat(path)).size;
  };
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isFile()) await count(path);
    if (entry.name === "nav.json" && entry.isFile()) {
      navText = await readFile(path, "utf8");
    } else if (entry.name === "index.html" && entry.isFile()) {
      if (await fits(path, say)) pages.push({ file: path, html: await readFile(path, "utf8") });
    } else if (entry.isDirectory() && isName(entry.name) && !reserved.has(entry.name)) {
      const files: string[] = [];
      for (const inner of await readdir(path, { withFileTypes: true })) {
        const file = join(path, inner.name);
        if (inner.isFile()) await count(file);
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
  if (files > maxFiles) say(folder, `${files} files: labd publishes at most ${maxFiles}`);
  if (bytes > maxBytes) say(folder, `${bytes} bytes: labd publishes at most ${maxBytes}`);

  // The nav: every page in it, and nothing in it that has no page.
  const navFilePath = join(folder, "nav.json");
  let navJSON: unknown;
  if (navText === undefined) {
    if (listing.size > 0) say(navFilePath, "missing: it names the sections and their pages");
  } else {
    try {
      navJSON = JSON.parse(navText);
    } catch (error) {
      say(navFilePath, `not JSON: ${(error as Error).message}`);
    }
    scanPrivate(navText, (line, text) => say(navFilePath, text, line), jsonStrings(navJSON));
  }
  const named = navJSON === undefined ? undefined : navFile.safeParse(navJSON);
  if (named && !named.success) say(navFilePath, `not a nav: ${issues(named.error.issues)}`);
  const inNav = new Set<string>();
  if (named?.success) {
    const sections = new Set<string>();
    for (const section of named.data.sections) {
      if (reserved.has(section.folder)) say(navFilePath, `names ${section.folder}, which is the search page's`);
      if (sections.has(section.folder)) say(navFilePath, `names the section ${section.folder} twice`);
      sections.add(section.folder);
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
  const tracked = trackedFiles(repositoryRoot);
  for (const page of pages) {
    const at = (text: string, line?: number) => say(page.file, text, line);
    const article = articles.get(key(page.at))!;
    const tree = checkHTML(page.html, at);
    checkLinks(tree, page, articles, nav, tracked, at);
    const charts = checkCharts(article, at);
    checkCommands(tree, at);
    // The source, what it reads as, what a reader reads (an address split
    // across elements is whole there) and the strings of its charts.
    scanPrivate(page.html, (line, text) => at(text, line), [...texts(tree), { text: article.text }, ...charts.flatMap(jsonStrings)]);
  }

  return written(problems);
}

const key = (at?: { section: string; page: string }) => (at ? `${at.section}/${at.page}` : "");

// What labd's docs hook publishes at most (docs/plans/lab-web.md, 1.5).
const maxFiles = 2000;
const maxBytes = 20_000_000;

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
    .map(({ file, line, text }) => `${hidden(file)}${line ? `:${line}` : ""}: ${hidden(text)}`);
}

// A problem names what it found in a page, a link for one: never with the
// private data in it, which a public log of CI would show.
function hidden(text: string) {
  let out = "";
  let from = 0;
  for (const finding of privateData(text)) {
    if (finding.index < from) continue;
    out += `${text.slice(from, finding.index)}<${finding.kind.replace(/^an? /, "")}>`;
    from = finding.index + finding.match.length;
  }
  return out + text.slice(from);
}

function issues(list: { path: PropertyKey[]; message: string }[]) {
  return list.map((issue) => `${issue.path.map(String).join(".") || "(top)"}: ${issue.message}`).join("; ");
}

// Elements whose end tag HTML lets a page leave out, and those that have none.
const optionalEnd = new Set(["li", "dt", "dd", "p", "rt", "rp", "optgroup", "option", "colgroup", "caption", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const voids = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const shownElements = new Set(schema.tagNames);
// What a list may hold, as HTML has it.
const lists: Record<string, string[]> = { ul: ["li"], ol: ["li"], dl: ["dt", "dd"] };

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
  walk(tree, (node, parents) => {
    if (node.type === "comment" && node.position) comments.push([node.position.start.offset ?? 0, node.position.end.offset ?? 0]);
    if (node.type !== "element") return;
    const line = node.position?.start.line;
    const tags = (node.data as { position?: { opening?: { start: { offset?: number } }; closing?: { start: { offset?: number } } } } | undefined)?.position;
    if (tags?.closing?.start.offset !== undefined) closings.add(tags.closing.start.offset);
    if (!shownElements.has(node.tagName)) say(`<${node.tagName}> is taken out by the web`, line);
    const within = schema.ancestors?.[node.tagName];
    if (within && !parents.some((parent) => within.includes(parent.tagName))) {
      say(`<${node.tagName}> outside ${within.map((tag) => `<${tag}>`).join(" or ")} is taken out by the web`, line);
    }
    const terms = node.children.flatMap((child) => (child.type === "element" ? [child.tagName === "dt" ? "t" : "d"] : []));
    if (node.tagName === "dl" && !/^(t+d+)*$/.test(terms.join(""))) say("<dl> holds groups of <dt> then <dd>", line);
    const holds = lists[node.tagName];
    for (const child of node.children) {
      if (holds && child.type === "element" && !holds.includes(child.tagName)) {
        say(`<${child.tagName}> within <${node.tagName}>, which holds only ${holds.map((tag) => `<${tag}>`).join(" and ")}`, child.position?.start.line);
      }
      if (holds && child.type === "text" && child.value.trim() !== "") {
        say(`text within <${node.tagName}>, which holds only ${holds.map((tag) => `<${tag}>`).join(" and ")}`, child.position?.start.line);
      }
    }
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

function walk(node: Root | Element, enter: (node: RootContent, parents: Element[]) => void, parents: Element[] = []) {
  for (const child of node.children as RootContent[]) {
    enter(child, parents);
    if (child.type === "element") walk(child, enter, [...parents, child]);
  }
}

const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

// A link leads to a page there is, or to one of its headings, or to a file
// of the repository; one the web takes out leads nowhere. A link to the Docs
// address or to the repository on GitHub is checked as a relative one is;
// other links out are not followed.
function checkLinks(tree: Root, page: Page, articles: Map<string, Article>, nav: Nav, tracked: Tracked, say: Say) {
  const file = page.at ? `/docs/site/${page.at.section}/${page.at.page}.html` : "/docs/site/index.html";
  const links: { href: string; line?: number }[] = [];
  walk(tree, (node) => {
    if (node.type === "element" && node.tagName === "a" && typeof node.properties.href === "string") {
      links.push({ href: node.properties.href, line: node.position?.start.line });
    }
  });
  const headings = (at?: { section: string; page: string }) => new Set(articles.get(key(at))?.headings.map((heading) => heading.id));
  const docsPage = (url: URL) => leadsToAPage(url, articles, nav, headings);

  for (const { href, line } of links) {
    const address = href.trim();
    let leads: boolean;
    if (!keptByTheWeb(href)) {
      say(`a link the web takes out: ${href}`, line);
      continue;
    } else if (/^https?:/i.test(address)) {
      const url = URL.canParse(address) ? new URL(address) : undefined;
      if (!url || !url.hostname) leads = false;
      else if (url.hostname.replace(/\.$/, "") === docsHost) leads = docsPage(url);
      else if (url.href.startsWith(`${repository}/`)) leads = inRepository(url, tracked);
      else continue;
    } else if (address === "" || address.startsWith("#") || address.startsWith("?")) {
      const fragment = address.includes("#") ? decode(address.slice(address.indexOf("#") + 1)) : "";
      leads = fragment === "" || (fragment !== undefined && headings(page.at).has(fragment));
    } else {
      const target = shown(href, file, "");
      leads = target.startsWith(`${repository}/`) ? inRepository(new URL(target), tracked) : docsPage(new URL(target, "https://docs.invalid"));
    }
    if (!leads) say(`a link that leads nowhere: ${href}`, line);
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

// A docs address: the front page, the search page, a section (which leads to
// its first page) or a page, and the heading its fragment names.
function leadsToAPage(url: URL, articles: Map<string, Article>, nav: Nav, headings: (at?: { section: string; page: string }) => Set<string>) {
  const parts = url.pathname.split("/").filter(Boolean).map(decode);
  const fragment = url.hash ? decode(url.hash.slice(1)) : undefined;
  if (parts.some((part) => part === undefined) || (url.hash && !fragment)) return false;
  if (parts.length === 0) return !fragment || (articles.has("") && headings(undefined).has(fragment));
  if (parts.length === 1) return !fragment && (parts[0] === "search" || nav.sections.some((section) => section.folder === parts[0]));
  if (parts.length !== 2) return false;
  const found = find(nav, parts[0]!, parts[1]!);
  if (!found) return false;
  return !fragment || headings({ section: found.page.section, page: found.page.page }).has(fragment);
}

// A file or folder of the repository on GitHub, at main.
function inRepository(url: URL, tracked: Tracked) {
  const path = decode(url.pathname.slice(new URL(repository).pathname.length + 1));
  return path !== undefined && path !== "" && !path.split("/").includes("..") && tracked(path.replace(/\/$/, ""));
}

// The files of the repository a link may name: those git tracks (not what a
// build or an install left beside them), or, out of a git checkout, those
// there are.
type Tracked = (path: string) => boolean;

function trackedFiles(root: string): Tracked {
  try {
    const listed = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 });
    const known = new Set<string>();
    for (const file of listed.split("\0").filter(Boolean)) {
      for (let path = file; path !== ""; path = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "") known.add(path);
    }
    return (path) => known.has(path);
  } catch {
    return (path) => {
      try {
        lstatSync(join(root, path));
        return true;
      } catch {
        return false;
      }
    };
  }
}

// Every chart a page holds, as the web reads it, passes the schema. The
// charts' JSON, for the privacy rules.
function checkCharts(article: Article, say: Say): unknown[] {
  const charts: unknown[] = [];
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
        charts.push(value);
        const chart = chartSchema.safeParse(value);
        if (!chart.success) say(`chart ${n} is not a chart: ${issues(chart.error.issues)}`);
        continue;
      }
      visit(child);
    }
  };
  visit(article.tree);
  return charts;
}

// A <lab-code> block is one command: its copy button copies the whole block,
// so a block of several would run them all at one paste, the second whether
// or not the first did what it should. The rule is kept simpler and stricter
// than a shell: a command may go on over several lines, each but the last
// ending in a backslash, and may pipe into another (`|`); a new line, `;`,
// `&&` or `||` outside quotes starts another command; a continued line may
// not end in `&`, `|` or `;` before its backslash; and a block holds no `#`
// comment. Output, or anything else not to be run, is shown in <pre><code>,
// which has no copy button.
function checkCommands(tree: Root, say: Say) {
  walk(tree, (node) => {
    if (node.type !== "element" || node.tagName !== "lab-code") return;
    const problem = commandProblem(textOf(node));
    if (problem) say(problem, node.position?.start.line);
  });
}

// What is wrong with a <lab-code> block's text, or undefined.
export function commandProblem(text: string): string | undefined {
  const read = readCommands(text);
  if (read.comment) return "a <lab-code> block holds a # comment: explain it outside the block";
  if (read.danglingContinuation) return "a <lab-code> line ends in &, | or ; before its backslash: the copied command would not be what it shows";
  if (read.count === 0) return "a <lab-code> block holds no command";
  if (read.count > 1) {
    return `a <lab-code> block holds ${read.count} commands, and its copy button copies them all: give each its own block, or show output in <pre><code>`;
  }
  return undefined;
}

// The commands a block's text holds, read as below.
export function commandCount(text: string): number {
  return readCommands(text).count;
}

// A block's text read as a shell would, near enough for the rule: a
// backslash that ends a line joins it to the next; outside single quotes a
// backslash takes the next character as it is; single quotes hold
// everything, double quotes everything but a backslash's escape (an
// apostrophe within them is a letter); and a # that starts a word outside
// quotes is a comment.
function readCommands(text: string) {
  let count = 0;
  let comment = false;
  let danglingContinuation = false;
  let words = false; // the command being read has a word yet
  let quote = ""; // ' or ", while inside one
  let wordStart = true;
  let last = ""; // the last character outside quotes that is not a space
  let operator = ""; // the unescaped character just before, across a continued line
  const next = (at: number) => {
    at += 1;
    while (text[at] === "\\" && text[at + 1] === "\n") at += 2;
    return at;
  };
  const end = () => {
    if (words) count += 1;
    words = false;
    wordStart = true;
  };
  for (let at = 0; at < text.length; at++) {
    const c = text[at];
    const before = operator;
    operator = "";
    if (quote === "'") {
      if (c === "'") quote = "";
      continue;
    }
    if (c === "\\" && text[at + 1] === "\n") {
      // A line continued: the two characters go, as a shell takes them out.
      if (!quote && /[&|;]/.test(last)) danglingContinuation = true;
      operator = before;
      at += 1;
      continue;
    }
    if (c === "\\") {
      at += 1; // the next character, whatever it is, is taken as it is
      words = true;
      wordStart = false;
      last = "x";
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = "";
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      words = true;
      wordStart = false;
      last = c;
    } else if (c === "#" && wordStart) {
      comment = true;
      while (at + 1 < text.length && text[at + 1] !== "\n") at += 1;
    } else if (c === "\n" || c === ";") {
      end();
      last = c;
    } else if ((c === "&" || c === "|") && text[at + 1] === c) {
      at += 1;
      end();
      last = c;
    } else if (c === "&" && !/[<>|]/.test(before) && text[next(at)] !== ">") {
      end();
      last = c;
    } else if (c === "|") {
      wordStart = true; // a pipe goes on into the next command of the same line
      last = operator = c;
    } else if (/\s/.test(c)) {
      wordStart = true;
    } else {
      words = true;
      wordStart = false;
      last = operator = c;
    }
  }
  end();
  return { count, comment, danglingContinuation };
}

function textOf(node: Element): string {
  return node.children.map((child) => (child.type === "text" ? child.value : child.type === "element" ? textOf(child) : "")).join("");
}

// Every string of a JSON value, its escapes read.
function jsonStrings(value: unknown): { text: string }[] {
  if (typeof value === "string") return [{ text: value }];
  if (value && typeof value === "object") return Object.entries(value).flatMap(([name, inner]) => [{ text: name }, ...jsonStrings(inner)]);
  return [];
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
// hostnames and token-like strings, the lab's own tokens among them. What
// names no one is let through: the loopback address (the web's local
// preview is http://127.0.0.1:3000), systemd's user@ units, GitHub's
// git@github.com, and a hex string alone in a link's path (a commit's). A
// finding is named by its kind and first characters only.
type Finding = { kind: string; match: string; index: number };

const H = "[0-9A-Fa-f]";
// Names no one's machine is known by: the image's own and Arch's.
const notPersonal = new Set(["localhost", "github.com", "omarchy", "archlinux", "alarm"]);
const H16 = `${H}{1,4}`;
const rules: { kind: string; pattern: RegExp; allow?: (match: string, text: string, index: number) => boolean }[] = [
  {
    kind: "an IP address",
    pattern: /(?<![\w.-])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\w|\.\d)/g,
    allow: (ip) => ip.startsWith("127."),
  },
  {
    kind: "an IP address",
    pattern: new RegExp(
      `(?<![\\w:.])(?:(?:${H16}:){7}${H16}|(?:${H16}(?::${H16}){0,6})?::(?:${H16}(?::${H16}){0,6})?(?<=[0-9A-Fa-f]))(?:%[\\w.-]+)?(?![\\w:])`,
      "g",
    ),
    allow: (ip) => ip === "::1",
  },
  {
    // One that ends in ::, as a prefix is written.
    kind: "an IP address",
    pattern: new RegExp(`(?<![\\w:.])(?:${H16}:){1,7}:(?![\\w:])`, "g"),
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
    // A machine's name as hostnamectl and /etc/hostname's readers give it.
    kind: "a hostname",
    pattern: /\b(?:[Ss]tatic |[Pp]retty |[Tt]ransient )?[Hh]ostname[ \t]*[:=][ \t]*["']?(?<found>[A-Za-z0-9][\w.-]*)/dg,
    allow: (host) => notPersonal.has(host.toLowerCase()),
  },
  {
    // The machine ssh and its kin are sent to: after a user@, or a name
    // with a hyphen, a digit or a dot within it, as no word of prose has.
    kind: "a hostname",
    pattern:
      /\b(?:ssh|scp|sftp|mosh|rsync)[ \t]+(?:-[^\s]+(?:[ \t]+\d+)?[ \t]+)*(?<found>[\w.-]+@[A-Za-z0-9][\w-]*(?:\.[\w-]+)*|(?![\d.]+\b)[A-Za-z0-9][\w-]*(?:\.[\w-]+)*)/dg,
    allow: (host) => notPersonal.has(host.toLowerCase().replace(/^.*@/, "")) || !/@|[-.\d]/.test(host),
  },
  {
    // user@host:path, as scp and rsync take it.
    kind: "a hostname",
    pattern: /(?<![\w.%+-])[\w.-]+@(?<found>[A-Za-z0-9][\w-]*(?:\.[\w-]+)*)(?=:[\w~/.])/dg,
    allow: (host) => notPersonal.has(host.toLowerCase()),
  },
  {
    // A link to a machine by its name alone.
    kind: "a hostname",
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/(?:[^/\s?#@"'<>]*@)?(?<found>[A-Za-z0-9-]+)(?=[:/?#\s"'<>]|$)/dgi,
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
      if (/[0-9A-Fa-f]{32}/.test(run)) return false;
      return !(/[A-Z]/.test(run) && /[a-z]/.test(run) && (run.match(/\d/g)?.length ?? 0) >= 3);
    },
  },
];

export function privateData(text: string): Finding[] {
  const found: Finding[] = [];
  for (const { kind, pattern, allow } of rules) {
    for (const m of text.matchAll(pattern)) {
      // A rule that reads its finding in context names it as "found".
      const [index, end] = m.indices?.groups?.found ?? [m.index, m.index + m[0].length];
      const match = text.slice(index, end);
      if (allow?.(match, text, index)) continue;
      if (found.some((one) => one.index === index && one.kind === kind)) continue;
      found.push({ kind, match, index });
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
