import { toHtml } from "hast-util-to-html";
import { describe, expect, test } from "vitest";
import { sanitize } from "./sanitize";

// What a browser would be given for a page's body, after the sanitiser.
const clean = (html: string) => toHtml(sanitize(html));

describe("the sanitiser", () => {
  test("keeps an article's prose as it is", () => {
    const prose =
      '<h1>Boot a kernel once</h1><p>Try a <a href="https://example.org/x">build</a> for <strong>one</strong> boot.</p>' +
      '<h2>Procedure</h2><ol start="2"><li>Lease a Mac from <a href="../use-the-lab/lease.html">Fleet</a>.</li></ol>' +
      "<pre><code>uname -r</code></pre>" +
      '<table><thead><tr><th>Machine</th></tr></thead><tbody><tr><td colspan="2">m1-pro</td></tr></tbody></table>';
    expect(clean(prose)).toBe(prose);
  });

  test.each([
    ["a script", '<p>a</p><script>alert(1)</script><p>b</p>', "<p>a</p><p>b</p>"],
    ["a script the parser takes for text", "<p>a<script>alert(1)</script></p>", "<p>a</p>"],
    ["an inline handler", '<p onclick="alert(1)">a</p><a href="/x" onmouseover="alert(1)">b</a>', '<p>a</p><a href="/x">b</a>'],
    ["an iframe", '<p>a</p><iframe src="https://example.org"></iframe>', "<p>a</p>"],
    ["an iframe with srcdoc", '<iframe srcdoc="<script>alert(1)</script>"></iframe>', ""],
    ["a form", '<form action="https://example.org"><label>Name <input name="n"></label><button>Send</button></form><p>a</p>', "<p>a</p>"],
    ["a style element", "<style>p { color: red }</style><p>a</p>", "<p>a</p>"],
    ["a style attribute", '<p style="background:url(https://example.org/t)">a</p>', "<p>a</p>"],
    ["a class and an id", '<p class="lab-action" id="content">a</p>', "<p>a</p>"],
    ["an SVG with a script", '<svg><script>alert(1)</script><a href="javascript:alert(1)"><text>x</text></a></svg><p>a</p>', "<p>a</p>"],
    ["MathML", "<math><mi>x</mi></math><p>a</p>", "<p>a</p>"],
    ["an object and an embed", '<object data="x.swf"></object><embed src="x.swf"><p>a</p>', "<p>a</p>"],
    ["an image", '<img src="x" onerror="alert(1)"><p>a</p>', "<p>a</p>"],
    ["a base and a meta", '<base href="https://example.org/"><meta http-equiv="refresh" content="0;url=https://example.org"><p>a</p>', "<p>a</p>"],
    ["a link element", '<link rel="stylesheet" href="https://example.org/x.css"><p>a</p>', "<p>a</p>"],
    ["a template", "<template><script>alert(1)</script></template><p>a</p>", "<p>a</p>"],
    ["a comment", "<!-- <script>alert(1)</script> --><p>a</p>", "<p>a</p>"],
    ["an unknown element, but not its text", "<blink>a</blink>", "a"],
    ["ARIA and data attributes", '<p aria-hidden="true" data-x="1" role="alert">a</p>', "<p>a</p>"],
  ])("removes %s", (_, page, left) => {
    expect(clean(page)).toBe(left);
  });

  test.each([
    ["javascript:", "javascript:alert(1)"],
    ["javascript: in capitals", "JaVaScRiPt:alert(1)"],
    ["javascript: behind a space", " javascript:alert(1)"],
    ["javascript: behind a control character", "\u0001javascript:alert(1)"],
    ["javascript: with a tab in it", "java\tscript:alert(1)"],
    ["javascript: with a newline in it", "java\nscript:alert(1)"],
    ["javascript: written as entities", "&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)"],
    ["javascript: with a hex entity", "jav&#x61;script:alert(1)"],
    ["javascript: with a named colon", "javascript&colon;alert(1)"],
    ["data:", "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="],
    ["vbscript:", "vbscript:msgbox(1)"],
    ["file:", "file:///etc/passwd"],
    ["mailto:", "mailto:someone@example.org"],
    ["a protocol-relative address", "//example.org/x"],
    ["a protocol-relative address with backslashes", "\\\\example.org/x"],
    ["a protocol-relative address with a slash and a backslash", "/\\example.org/x"],
    ["a protocol-relative address behind a space", "  //example.org/x"],
    ["a protocol-relative address with a tab in it", "/\t/example.org/x"],
  ])("drops a link to %s, and keeps its text", (_, href) => {
    expect(clean(`<p><a href="${href}">x</a></p>`)).toBe("<p><a>x</a></p>");
  });

  test.each(["https://example.org/x?y=1#z", "http://example.org/", "../kernels/boot-once.html", "boot-once.html#procedure", "/kernels", "#procedure", "?q=1"])(
    "keeps a link to %s",
    (href) => {
      expect(clean(`<p><a href="${href}">x</a></p>`)).toBe(`<p><a href="${href}">x</a></p>`);
    },
  );

  test("keeps the lab's own elements with their attributes and nothing more", () => {
    expect(clean('<lab-callout kind="warning" onclick="x()" style="x">Save your work.</lab-callout>')).toBe(
      '<lab-callout kind="warning">Save your work.</lab-callout>',
    );
    expect(clean('<lab-code prompt="$" class="x">uname -r</lab-code>')).toBe('<lab-code prompt="$">uname -r</lab-code>');
    expect(clean('<lab-chart>{"type":"line"}</lab-chart>')).toBe('<lab-chart>{"type":"line"}</lab-chart>');
  });

  test("lets a callout hold only the kinds it has", () => {
    expect(clean('<lab-callout kind="danger">a</lab-callout>')).toBe("<lab-callout>a</lab-callout>");
  });

  test("keeps no element inside a chart, only its text", () => {
    expect(clean("<lab-chart><script>alert(1)</script><b>{}</b></lab-chart>")).toBe("<lab-chart>{}</lab-chart>");
  });
});
