// The Content Security Policy of a page. A browser may load only what the web
// itself serves, and a script or style written into the page runs only under
// the nonce made for that request.
//
// `next dev` is let two things more, as Next's guide to a policy has them:
// React rebuilds the server's error stacks with eval, and Next's own tools
// write their styles into the page with no nonce. A style's nonce is left out
// there, since beside one a browser ignores 'unsafe-inline'.
//
// signIn is GitHub's origin where the page's process signs people in: the
// sign-in form's answer sends the browser there, and a form may go only
// where form-action names.
export function contentSecurityPolicy(nonce: string, { development = false, signIn = "" } = {}): string {
  const script = `'self' 'nonce-${nonce}' 'strict-dynamic'`;
  return [
    "default-src 'none'",
    `script-src ${script}${development ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    `form-action 'self'${signIn ? ` ${signIn}` : ""}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
