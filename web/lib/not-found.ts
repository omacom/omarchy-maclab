import { fleetMissing } from "./fleet/ahead";
import { hasLabd } from "./labd/ahead";
import { missingPerson, personalPages } from "./people/ahead";
import { connected, missing } from "./performance/connected";
import { signInOn } from "./auth/settings";
import { readDocs } from "./docs/folder";
import { docsAt } from "./docs/nav";
import { missingFixturePage } from "./missing-fixture-page";
import { missingResult } from "./results/read";
import { fixturesOn } from "./fixtures";

// Decide before a loading boundary sends the status. A missing page goes
// straight to the global 404 document with the request's policy. Only the
// proxy sets this header, including for the Docs preview on the Lab address.
export const notFoundOf = "x-lab-not-found";

// Routes hidden in a standalone build. The personal pages also run with
// a configured labd or in the process that signs people in.
export const playedRoutes = [
  "/lend",
  "/me",
  "/my-macs",
  "/people",
  "/sign-in",
  "/terms",
];

// The routes wired to labd's client (lib/labd) that still read a fixture in
// its place where LAB_WEB_FIXTURES=1 says so: found either way, since without
// fixtures they show what labd answers.
const fleetRoutes = ["/fleet", "/jobs", "/macs"];
export const wiredRoutes = ["/status", "/models", "/results", ...connected, ...fleetRoutes];

const under = (path: string, route: string) => path === route || path.startsWith(`${route}/`);

// Which address's not-found page answers a path of the app (after any base
// path, and after the Docs address's rewrite), or undefined to render it.
export async function notFoundAhead(path: string, query = new URLSearchParams(), from = new Headers()): Promise<"lab" | "docs" | undefined> {
  if (under(path, "/docs")) return (await docsHave(path.slice("/docs".length))) ? undefined : "docs";
  // The web's own sign-in (lib/auth) is real wherever the process signs
  // people in, fixtures or none; a Mac's approval below it uses labd.
  if (path === "/sign-in") return signInOn() ? undefined : "lab";
  const results = under(path, "/results") || under(path, "/models");
  const performance = connected.some(route => under(path, route));
  const fleet = fleetRoutes.some(route => under(path, route));
  if (!fleet && !results && !performance && !playedRoutes.some(route => under(path, route))) return undefined;
  if (fixturesOn()) return (await missingFixturePage(path, query)) ? "lab" : undefined;
  if (fleet) return (await fleetMissing(path, from)) ? "lab" : undefined;
  if (results) return (await missingResult(path, from)) ? "lab" : undefined;
  if (performance) return (await missing(path, query, from)) ? "lab" : undefined;
  if (!personalPages.some(route => under(path, route)) || !hasLabd()) return "lab";
  return path === "/people" && await missingPerson(query, from) ? "lab" : undefined;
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
