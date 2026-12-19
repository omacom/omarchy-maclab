import { toHtml } from "hast-util-to-html";
import { describe, expect, test } from "vitest";
import { readArticle, repository, shown } from "./article";

const page = { section: "kernels", page: "boot-once" };

describe("a page made ready to show", () => {
  test("gives its title, and its headings with ids for the contents", () => {
    const article = readArticle(
      "<h1>Boot a kernel once</h1><p>Try a build.</p><h2>Procedure</h2><h3>After the boot</h3><h2>Boot times</h2><h2>Procedure</h2><h1>Another</h1>",
      page,
      "/docs",
    );
    expect(article.title).toBe("Boot a kernel once");
    expect(article.headings).toEqual([
      { id: "procedure", text: "Procedure", depth: 2 },
      { id: "after-the-boot", text: "After the boot", depth: 3 },
      { id: "boot-times", text: "Boot times", depth: 2 },
      { id: "procedure-2", text: "Procedure", depth: 2 },
    ]);
    expect(toHtml(article.tree)).toContain('<h2 id="boot-times">Boot times</h2>');
  });

  test("gives a heading no id the shell has", () => {
    const [heading] = readArticle("<h2>Content</h2><h2>_on this page</h2>", page, "").headings;
    expect(heading.id).toBe("content");
    for (const { id } of readArticle("<h2>_content</h2><h2>__</h2>", page, "").headings) expect(id).not.toMatch(/^_/);
  });

  test("has no title when it has no H1", () => {
    expect(readArticle("<p>a</p>", page, "/docs").title).toBeUndefined();
  });

  test("gives the text a reader reads, a chart by its title", () => {
    const article = readArticle(
      '<h1>Boot</h1><p>One <b>word</b>, <a href="x.html">a link</a>.</p><ul><li>two</li><li>three</li></ul>' +
        '<lab-chart>{"type":"line","title":"Boot times","series":[{"name":"a","points":[["x",1],["y",2]]}]}</lab-chart>' +
        '<lab-chart>{"type":"pie","title":"Shares","series":[]}</lab-chart><script>hidden()</script>',
      page,
      "",
    );
    expect(article.text).toBe("Boot One word, a link. two three Boot times");
  });

  test("hands a chart its JSON and its number in the page", () => {
    const article = readArticle("<lab-chart>{}</lab-chart><lab-chart> [] </lab-chart>", page, "");
    const charts = article.tree.children.map((node) => (node.type === "element" ? node.properties : {}));
    expect(charts).toEqual([
      { json: "{}", number: 1 },
      { json: " [] ", number: 2 },
    ]);
  });

  test("makes the links of its body work where it is shown", () => {
    const article = readArticle('<p><a href="available-builds.html">a</a> <a href="javascript:x()">b</a></p>', page, "/docs");
    expect(toHtml(article.tree)).toBe('<p><a href="/docs/kernels/available-builds">a</a> <a>b</a></p>');
  });
});

describe("where a page's link takes a reader", () => {
  const file = "/docs/site/kernels/boot-once.html";

  test.each([
    ["another page of its section", "available-builds.html", "/docs/kernels/available-builds"],
    ["a page of another section, at a heading", "../use-the-lab/lease.html#before", "/docs/use-the-lab/lease#before"],
    ["the front page", "../index.html", "/docs"],
    ["a page named index", "../hardware/index.html", "/docs/hardware/index"],
    ["a page from the root", "/hardware/supported-models", "/docs/hardware/supported-models"],
    ["the front page from the root", "/", "/docs"],
    ["a heading of its own", "#procedure", "#procedure"],
    ["another host", "https://example.org/a.html", "https://example.org/a.html"],
  ])("%s", (_, href, to) => {
    expect(shown(href, file, "/docs")).toBe(to);
  });

  test("goes to a page at the Docs address's root", () => {
    expect(shown("available-builds.html?x=1", file, "")).toBe("/kernels/available-builds?x=1");
    expect(shown("../index.html#top", file, "")).toBe("/#top");
  });

  test.each([
    ["an ADR", "../../adr/0007-the-lab-web-in-nextjs.md", "/docs/adr/0007-the-lab-web-in-nextjs.md"],
    ["the spec, at a section", "../../spec/spec.md#2-scope", "/docs/spec/spec.md#2-scope"],
    ["the glossary", "../../../GLOSSARY.md", "/GLOSSARY.md"],
    ["a file above the repository, which is its root", "../../../../../x.md", "/x.md"],
  ])("goes to %s on GitHub", (_, href, path) => {
    expect(shown(href, file, "/docs")).toBe(`${repository}${path}`);
  });
});
