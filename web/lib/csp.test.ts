import { expect, test } from "vitest";
import { contentSecurityPolicy } from "./csp";

test("a page may load only what the web serves, and run inline code only under its request's nonce", () => {
  expect(contentSecurityPolicy("bm9uY2U=")).toBe(
    "default-src 'none'; " +
      "script-src 'self' 'nonce-bm9uY2U=' 'strict-dynamic'; " +
      "style-src 'self' 'nonce-bm9uY2U='; " +
      "img-src 'self' data:; " +
      "font-src 'self'; " +
      "connect-src 'self'; " +
      "form-action 'self'; " +
      "base-uri 'none'; " +
      "frame-ancestors 'none'",
  );
});

test("under next dev, Next's own tooling may also evaluate code and write styles", () => {
  const directives = (policy: string) => policy.split("; ");
  const built = directives(contentSecurityPolicy("bm9uY2U="));
  const dev = directives(contentSecurityPolicy("bm9uY2U=", { development: true }));

  expect(dev.filter((directive) => !built.includes(directive))).toEqual([
    "script-src 'self' 'nonce-bm9uY2U=' 'strict-dynamic' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
  ]);
  expect(dev).toHaveLength(built.length);
});

test("where the process signs people in, a form may also go on to GitHub", () => {
  const directives = (policy: string) => policy.split("; ");
  const built = directives(contentSecurityPolicy("bm9uY2U="));
  const signingIn = directives(contentSecurityPolicy("bm9uY2U=", { signIn: "https://github.com" }));
  expect(signingIn.filter((directive) => !built.includes(directive))).toEqual(["form-action 'self' https://github.com"]);
  expect(signingIn).toHaveLength(built.length);
});
