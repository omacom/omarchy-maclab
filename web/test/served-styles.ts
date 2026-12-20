// What a served page carries that the production policy (lib/csp.ts) refuses
// to style: a style attribute, which no nonce can let through, and a style
// element without the request's nonce. A browser drops both and logs a
// Content Security Policy violation; React may set styles through the DOM
// once the page runs, which the policy lets through. With the request's
// nonce, a style element must carry that one.
export function refusedStyles(html: string, nonce?: string): string[] {
  const attrs = [...html.matchAll(/<[a-zA-Z][^>]*\sstyle="[^"]*"[^>]*>/g)].map((m) => m[0].slice(0, 160));
  const carries = (tag: string) => {
    const got = /\snonce="([^"]+)"/.exec(tag)?.[1];
    return got !== undefined && (nonce === undefined || got === nonce);
  };
  const elements = [...html.matchAll(/<style\b[^>]*>/g)].map((m) => m[0]).filter((tag) => !carries(tag));
  return [...attrs, ...elements];
}
