// The Docs address. The tunnel sends every path of it to the web, which shows
// the docs pages at its root. On any other address of the web they are under
// /docs, which is where a local preview shows them.
export const docsHost = "docs.omarchy-mac.org";

// Where the Lab | Docs switch takes a reader of the Docs address.
export const labAddress = "https://lab.omarchy-mac.org/";

const hostname = (host: string | null | undefined) =>
  (host ?? "")
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");

export const onDocsAddress = (host: string | null | undefined) => hostname(host) === docsHost;

// The path the docs pages are under, for a request to `host`.
export const docsBase = (host: string | null | undefined) => (onDocsAddress(host) ? "" : "/docs");

// The path a request to the Docs address is answered from, or undefined for a
// path that is not a page's: Next's own files are where they always are.
export function docsPath(pathname: string): string | undefined {
  if (pathname.startsWith("/_next/") || pathname === "/favicon.ico" || pathname === "/icon.svg") return undefined;
  return pathname === "/" ? "/docs" : `/docs${pathname}`;
}
