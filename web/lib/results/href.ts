// labd's answers link its own pages, at the addresses they had before the
// web (/models/j314s, /reports/abc). webHref says where the web shows each:
// the Results pages under /results, every other page where it was. An
// export or another /api address is labd's and is served by labd: exportHref.

const results: [RegExp, string][] = [
  [/^\/r\/([^/?#]+)(?=$|[?#])/, "/results/reports/$1"],
  [/^\/matrix(?=$|[?#])/, "/results"],
  [/^\/(models|features|reports|compares)(?=$|[/?#])/, "/results/$1"],
  [/^\/(gaps|aurora|data)(?=$|[?#])/, "/results/$1"],
];

export function webHref(href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  if (/^\/reports\/[^/]+\/deletion(?:$|[?#])/.test(href)) return href;
  for (const [from, to] of results) {
    if (from.test(href)) return href.replace(from, to);
  }
  return href;
}

// An export link, as labd gave it: an address under /api, which the tunnel
// sends to labd whatever build of the web the page came from. Anything else
// is no export.
export function exportHref(href: string): string | undefined {
  return /^\/api\/v1\/[a-z.]+(\?|$)/.test(href) ? href : undefined;
}
