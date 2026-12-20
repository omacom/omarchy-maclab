import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { type Article, readArticle } from "./article";
import { buildNav, isName, type Listing, type Nav } from "./nav";
import { buildIndex, type SearchIndex } from "./search";

// The docs pages are read from one folder: LAB_DOCS_DIR. On the mini that is
// the folder labd swaps each published commit's pages into,
// /var/lab-web/docs/current, which the web's launchd job names. Unset, it is
// the repository's own docs/site, beside the web's folder, for a local preview.
export function docsFolder() {
  return resolve(process.env.LAB_DOCS_DIR || join(process.cwd(), "..", "docs", "site"));
}

// A page larger than this is not a page: not listed, shown or searched.
export const maxPageBytes = 1024 * 1024;

// The pages there are. Only names a path may take, only folders and regular
// files no larger than a page may be: a link is not followed, whatever it
// points at.
async function list(folder: string): Promise<Listing> {
  const listing: Listing = new Map();
  for (const section of await entries(folder)) {
    if (!section.isDirectory() || !isName(section.name)) continue;
    const pages: string[] = [];
    for (const file of await entries(join(folder, section.name))) {
      const page = file.name.replace(/\.html$/, "");
      if (!file.isFile() || !file.name.endsWith(".html") || !isName(page)) continue;
      if (await regularFile(join(folder, section.name, file.name))) pages.push(page);
    }
    listing.set(section.name, pages);
  }
  return listing;
}

async function entries(folder: string) {
  try {
    return await readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function readJSON(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return undefined;
  }
}

export type Docs = { folder: string; nav: Nav; home: boolean };

// The pages as they are now. On the mini the folder is a link that labd swaps
// to each published commit's pages: it is followed once, and everything a
// request reads comes from the one set it found.
export async function readDocs(): Promise<Docs> {
  const folder = await followOnce(docsFolder());
  const [listing, file, home] = await Promise.all([
    list(folder),
    readJSON(join(folder, "nav.json")),
    regularFile(join(folder, "index.html")),
  ]);
  return { folder, nav: buildNav(file, listing), home };
}

// The set the folder's link points at now. On macOS, following a link as labd
// renames a new one over it can fail with EINVAL: it is followed again then.
// A folder that is no link (the local preview's docs/site), or none at all, is
// read as it is. A link that cannot be followed fails the request, which
// would otherwise read each file through the link, maybe from two sets.
async function followOnce(path: string): Promise<string> {
  for (let tries = 1; ; tries++) {
    try {
      return await realpath(path);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EINVAL" && tries < 5) {
        await new Promise((tick) => setImmediate(tick));
        continue;
      }
      const link = await lstat(path).then(
        (stat) => stat.isSymbolicLink(),
        () => false,
      );
      if (!link) return path;
      throw new Error(`the docs folder ${path} cannot be followed: ${code ?? err}`);
    }
  }
}

async function regularFile(path: string) {
  try {
    const stat = await lstat(path);
    return stat.isFile() && stat.size <= maxPageBytes;
  } catch {
    return false;
  }
}

// A page's file: <section>/<page>.html, or index.html for the front page. The
// names come from the folder's own listing (readDocs), never from a request.
export function pageFile(folder: string, at?: { section: string; page: string }) {
  return at ? join(folder, at.section, `${at.page}.html`) : join(folder, "index.html");
}

export async function readPage(
  folder: string,
  at: { section: string; page: string } | undefined,
  base: string,
): Promise<Article | undefined> {
  const file = pageFile(folder, at);
  try {
    if (!(await regularFile(file))) return undefined;
    return readArticle(await readFile(file, "utf8"), at, base);
  } catch {
    return undefined;
  }
}

const run = promisify(execFile);

// The day a page last changed. In a checkout of the repository that is the
// day of the last commit that changed it. Elsewhere it is the day its file
// was last written: the pages labd publishes carry the time of the commit
// they come from.
export async function lastChanged(folder: string, file: string): Promise<string | undefined> {
  if (inCheckout(folder)) {
    try {
      const { stdout } = await run("git", ["log", "-1", "--format=%cs", "--", file], { cwd: folder, timeout: 5000 });
      if (/^\d{4}-\d{2}-\d{2}$/.test(stdout.trim())) return stdout.trim();
    } catch {
      // Not a commit yet: the file's own time below.
    }
  }
  try {
    return (await lstat(file)).mtime.toISOString().slice(0, 10);
  } catch {
    return undefined;
  }
}

// Whether a folder is in a git checkout, found without running git: the mini
// runs no git, and its pages are no checkout.
function inCheckout(folder: string) {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return true;
    if (dirname(at) === at) return false;
  }
}

// The search index, made from the pages when they are first searched and
// again whenever the folder holds other pages or other files.
let made: { key: string; index: SearchIndex } | undefined;

export async function searchIndex(docs: Docs, base: string): Promise<SearchIndex> {
  const at = (page: Nav["pages"][number]) => ({ section: page.section, page: page.page });
  const files = [...(docs.home ? [undefined] : []), ...docs.nav.pages.map(at)];
  const stats = await Promise.all(files.map((page) => lstat(pageFile(docs.folder, page)).catch(() => undefined)));
  const key = JSON.stringify([
    docs.folder,
    base,
    docs.nav,
    stats.map((stat) => (stat ? [stat.mtimeMs, stat.size] : null)),
  ]);
  if (made?.key === key) return made.index;

  const pages = await Promise.all(
    files.map(async (page) => {
      const article = await readPage(docs.folder, page, base);
      if (!article) return undefined;
      const entry = page && docs.nav.pages.find((one) => one.section === page.section && one.page === page.page);
      const section = page && docs.nav.sections.find((one) => one.folder === page.section);
      return {
        href: page ? `${base}/${page.section}/${page.page}` : base || "/",
        title: entry ? entry.title : (article.title ?? "Docs"),
        section: section ? section.title : "Docs",
        headings: article.headings.map((heading) => heading.text),
        text: [article.title, article.text].filter(Boolean).join(" "),
      };
    }),
  );
  const index = buildIndex(pages.filter((page) => page !== undefined));
  made = { key, index };
  return index;
}
