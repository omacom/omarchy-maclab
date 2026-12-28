import type { Schemas } from "@/lib/labd/contract";

// labd names the pages by their original addresses. Only the spelling of
// their destinations belongs here. A section opens its first available page.
const pages: Record<string, [string, string?]> = {
  "/": ["Home"],
  "/macs": ["Fleet", "/fleet"],
  "/my-macs": ["My Macs"],
  "/boot": ["Boot"],
  "/jobs": ["Jobs"],
  "/matrix": ["Results", "/results"],
  "/models": ["Models", "/results/models"],
  "/features": ["Features", "/results/features"],
  "/gaps": ["Gaps", "/results/gaps"],
  "/aurora": ["Aurora", "/results/aurora"],
  "/reports": ["Reports", "/results/reports"],
  "/data": ["Data", "/results/data"],
  "/compares": ["Compares", "/results/compares"],
  "/performance": ["Performance"],
  "/builds": ["Builds"],
  "/builds/sets": ["Package sets"],
  "/candidates": ["Candidates"],
  "/releases": ["Releases"],
  "/people": ["People"],
  "/me": ["My account"],
  "/lend": ["Lend a Mac"],
  "/status": ["Status"],
  "/terms": ["Terms"],
};

export type Destination = { label: string; href: string };
export type Section = Destination & { pages: Destination[] };

export const installHome = "/?home=1";

export function navigation(sections: Schemas["MeAnswer"]["sections"], fleet = false): Section[] {
  return (sections ?? []).flatMap(({ name, pages: paths }) => {
    const links = (paths ?? []).flatMap((path) => {
      if (!Object.hasOwn(pages, path)) return [];
      if (fleet && path === "/") return [{ label: "Home", href: installHome }];
      const [label, href = path] = pages[path];
      return [{ label, href }];
    });
    return links.length ? [{ label: name, href: links[0].href, pages: links }] : [];
  });
}

export const commands = (sections: Section[]) => sections.flatMap((section) => section.pages);

export function offers(me: Schemas["MeAnswer"], path: string) {
  return me.sections?.some((section) => section.pages?.includes(path)) ?? false;
}

// Fleet's list is the M team and up page. A Volunteer's My Macs is separate.
export const hasFleet = (me: Schemas["MeAnswer"]) => me.signed_in && offers(me, "/macs");

const routes = Object.entries(pages)
  .map(([page, [, href]]) => ({ page, href: href ?? page }))
  .sort((a, b) => b.href.length - a.href.length);

export function pageOf(path: string) {
  if (path === "/lend/confirm" || path.startsWith("/sign-in/mac/")) return "/me";
  // The individual report decides whether a Compare is published.
  if (path.startsWith("/results/compares/")) return;
  if (path.startsWith("/reports/")) return "/reports";
  return routes.find(({ href }) => path === href || path.startsWith(href + "/"))?.page;
}
