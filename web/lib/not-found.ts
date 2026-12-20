import { signInOn } from "./auth/settings";
import { readDocs } from "./docs/folder";
import { docsAt } from "./docs/nav";
import { fixturesOn, readFixture } from "./fixtures";

// A page that throws notFound() while it renders gets from Next an empty
// document, which only the browser's scripts fill in. So the proxy asks here
// first, and sends a page it knows to be not found to Next's own not-found
// page (app/not-found.tsx), which is drawn on the server. The request header
// notFoundOf tells that page which address's not-found page to draw; the
// proxy removes any a visitor sends. A page's own notFound() stays, for what
// only it can know.
export const notFoundOf = "x-lab-not-found";

// The Lab address's routes that play labd from fixtures until each is wired
// to labd's client (lib/labd; Status is). Each one's layout or data says so too; without
// LAB_WEB_FIXTURES=1 nothing under them is found.
export const playedRoutes = [
  "/boot",
  "/builds",
  "/candidates",
  "/fleet",
  "/jobs",
  "/lend",
  "/macs",
  "/me",
  "/my-macs",
  "/people",
  "/performance",
  "/releases",
  "/results",
  "/sign-in",
  "/terms",
];

// The routes wired to labd's client (lib/labd) that still read a fixture in
// its place where LAB_WEB_FIXTURES=1 says so: found either way, since without
// fixtures they show what labd answers.
export const wiredRoutes = ["/status"];

const under = (path: string, route: string) => path === route || path.startsWith(`${route}/`);

// Which address's not-found page answers a path of the app (after any base
// path, and after the Docs address's rewrite), or undefined to render it.
export async function notFoundAhead(path: string): Promise<"lab" | "docs" | undefined> {
  if (under(path, "/docs")) return (await docsHave(path.slice("/docs".length))) ? undefined : "docs";
  // The web's own sign-in (lib/auth) is real wherever the process signs
  // people in, fixtures or none; only a Mac's sign-in below it is played.
  if (path === "/sign-in") return signInOn() ? undefined : "lab";
  if (!playedRoutes.some((route) => under(path, route))) return undefined;
  if (!fixturesOn()) return "lab";
  // A lab sign-in address is found only where a fixture plays it.
  const signIn = /^\/sign-in\/mac\/([^/]+)$/.exec(path);
  if (signIn && (await readFixture("sign-in", signIn[1])) === undefined) return "lab";
  return undefined;
}

// Whether the docs have a page at this path below their base. A folder that
// cannot be read is left to the page, which fails as it would.
async function docsHave(rest: string): Promise<boolean> {
  let slug: string[];
  try {
    slug = rest.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return false;
  }
  if (slug.length === 1 && slug[0] === "search") return true;
  try {
    return docsAt((await readDocs()).nav, slug) !== undefined;
  } catch {
    return true;
  }
}
