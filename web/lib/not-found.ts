import { signInOn } from "./auth/settings";
import { readDocs } from "./docs/folder";
import { docsAt } from "./docs/nav";
import { missingFixturePage } from "./missing-fixture-page";
import { fixturesOn } from "./fixtures";

// Decide before a loading boundary sends the status. A missing page goes
// straight to the global 404 document with the request's policy. Only the
// proxy sets this header, including for the Docs preview on the Lab address.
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
export async function notFoundAhead(path: string, query = new URLSearchParams()): Promise<"lab" | "docs" | undefined> {
  if (under(path, "/docs")) return (await docsHave(path.slice("/docs".length))) ? undefined : "docs";
  // The web's own sign-in (lib/auth) is real wherever the process signs
  // people in, fixtures or none; only a Mac's sign-in below it is played.
  if (path === "/sign-in") return signInOn() ? undefined : "lab";
  if (!playedRoutes.some((route) => under(path, route))) return undefined;
  if (!fixturesOn()) return "lab";
  return (await missingFixturePage(path, query)) ? "lab" : undefined;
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
  // Only the literal path matches the search route. Encoded names are slugs.
  if (rest === "/search") return true;
  try {
    return docsAt((await readDocs()).nav, slug) !== undefined;
  } catch {
    return true;
  }
}
