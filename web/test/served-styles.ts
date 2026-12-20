// What a served page carries that the production policy (lib/csp.ts) refuses
// to style: a style attribute, which no nonce can let through, and a style
// element without the request's nonce. A browser drops both and logs a
// Content Security Policy violation; React may set styles through the DOM
// once the page runs, which the policy lets through.
export function refusedStyles(html: string): string[] {
  const attrs = [...html.matchAll(/<[a-zA-Z][^>]*\sstyle="[^"]*"[^>]*>/g)].map((m) => m[0].slice(0, 160));
  const elements = [...html.matchAll(/<style\b[^>]*>/g)].map((m) => m[0]).filter((tag) => !/\snonce="[^"]+"/.test(tag));
  return [...attrs, ...elements];
}
