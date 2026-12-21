import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { checkDocs, commandCount, commandProblem, privateData } from "./check";

// A repository with docs pages in docs/site, as a pull request has them.
let repository: string;
let site: string;

function write(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repository, path, ".."), { recursive: true });
    writeFileSync(join(repository, path), text);
  }
}

const nav = (sections: Record<string, string[]>) =>
  JSON.stringify({
    sections: Object.entries(sections).map(([folder, pages]) => ({
      folder,
      title: folder,
      pages: pages.map((page) => ({ page, title: page })),
    })),
  });

const chart = JSON.stringify({
  type: "line",
  title: "m2-max boot times",
  unit: "s",
  series: [{ name: "m2-max", colour: 2, points: [["14:20", 14.8], ["14:25", 13.9]] }],
});

// Pages that pass: links between them, to a heading, to a file of the
// repository and out; a chart; addresses that name no one.
const good = {
  "docs/spec/spec.md": "# The spec\n",
  "docs/site/nav.json": nav({ kernels: ["boot-once", "default-kernel"], lab: ["power-ladder"] }),
  "docs/site/index.html": '<h1>Docs</h1><p>Start at <a href="kernels/boot-once.html">Boot once</a>.</p>',
  "docs/site/kernels/boot-once.html": [
    "<h1>Boot once</h1>",
    "<h2>Before you start</h2>",
    '<p>See <a href="default-kernel.html#which-kernel">which kernel</a>, <a href="../lab/power-ladder">the power ladder</a>,',
    ' <a href="/kernels">the kernels</a>, <a href="/">the docs</a>, <a href="#before-you-start">above</a>,',
    ' <a href="../../spec/spec.md#the-spec">the spec</a> and <a href="https://github.com/omacom/omarchy-maclab/commit/7e4c6c28a3f1e0b2d4c6e8f0a1b3c5d7e9f1a2b4">the commit</a>.</p>',
    "<lab-callout kind=note><p>Clone with git@github.com:omacom/omarchy-maclab.git.</p></lab-callout>",
    '<lab-code prompt="$">pnpm docs</lab-code><p>Then open http://127.0.0.1:3000/docs.</p>',
    `<lab-chart>${chart}</lab-chart>`,
    "<ul><li>user@1000.service<li>3440x1440@59.97<li>ssh into the Mac, as <code>ssh omarchy</code></ul>",
    "<table><tr><th>Mac<td>m2-max</table>",
  ].join("\n"),
  "docs/site/kernels/default-kernel.html": "<h1>Default kernel</h1><h2>Which kernel</h2><p>The one Aurora ships.</p>",
  "docs/site/lab/power-ladder.html": "<h1>The power ladder</h1><p>SSH, then <code>lab reset</code>, then the owner.</p>",
};

beforeEach(() => {
  repository = mkdtempSync(join(tmpdir(), "lab-docs-check-"));
  site = join(repository, "docs", "site");
});

afterEach(() => {
  rmSync(repository, { recursive: true, force: true });
});

const check = () => checkDocs(site, repository);

test("passes pages that are valid, linked, in the nav, charted and private to no one", async () => {
  write(good);
  expect(await check()).toEqual([]);
});

test("passes a repository with no docs pages yet", async () => {
  expect(await check()).toEqual([]);
});

// Each case changes the good pages and is refused for the one reason it names.
test.each<[string, Record<string, string>, RegExp]>([
  // Private data, anywhere in a page or the nav.
  ["a private IPv4 address", { "docs/site/lab/power-ladder.html": "<p>The mini is at 192.168.1.20.</p>" }, /power-ladder\.html:1: an IP address/],
  ["an IPv4 address in a link", { "docs/site/lab/power-ladder.html": '<p><a href="http://10.0.0.1:8080/">the mini</a></p>' }, /power-ladder\.html:1: an IP address/],
  ["an IP address written as entities", { "docs/site/lab/power-ladder.html": "<p>At 10&#46;0.0.1.</p>" }, /power-ladder\.html:1: an IP address/],
  ["an IPv6 address", { "docs/site/lab/power-ladder.html": "<p>Then\nfe80::1c2b:3aff:fe4d:5e6f%en0.</p>" }, /power-ladder\.html:2: an IP address/],
  ["an IPv6 prefix", { "docs/site/lab/power-ladder.html": "<p>The prefix fd12:3456::.</p>" }, /an IP address/],
  ["an address split across elements", { "docs/site/lab/power-ladder.html": "<p>At 10.0.<strong>0.9</strong>.</p>" }, /an IP address/],
  ["an address in a chart's escapes", { "docs/site/kernels/default-kernel.html": `<h1>x</h1><lab-chart>${chart.replace("m2-max boot times", "at \\u0031\\u0030.0.0.1")}</lab-chart>` }, /default-kernel\.html: an IP address/],
  ["an address in the nav's escapes", { "docs/site/nav.json": good["docs/site/nav.json"].replace('"title":"lab"', '"title":"\\u0031\\u0030.0.0.1"') }, /nav\.json: an IP address/],
  ["a MAC address", { "docs/site/lab/power-ladder.html": "<p>Wi-Fi 3c:22:fb:01:02:03.</p>" }, /a MAC address/],
  ["an e-mail address", { "docs/site/lab/power-ladder.html": "<p>Ask bob@example.org.</p>" }, /an e-mail address/],
  ["a mailto link", { "docs/site/lab/power-ladder.html": '<p><a href="mailto:bob@example.org">Bob</a></p>' }, /an e-mail address/],
  ["a hostname on a private network", { "docs/site/lab/power-ladder.html": "<p>ssh example-mac.local</p>" }, /a hostname/],
  ["a Tailscale hostname", { "docs/site/lab/power-ladder.html": "<p>ssh mini.tail1234.ts.net</p>" }, /a hostname/],
  ["a hostname as hostnamectl gives it", { "docs/site/lab/power-ladder.html": "<pre>Static hostname: mini-office</pre>" }, /a hostname/],
  ["a machine ssh is sent to", { "docs/site/lab/power-ladder.html": "<pre>ssh mini.example.org</pre>" }, /a hostname/],
  ["a machine ssh is sent to as someone", { "docs/site/lab/power-ladder.html": "<pre>ssh -A ada@mini</pre>" }, /a hostname/],
  ["a machine ssh is sent to past its options", { "docs/site/lab/power-ladder.html": "<pre>ssh -p 22 mini-office</pre>" }, /a hostname/],
  ["a machine scp copies to", { "docs/site/lab/power-ladder.html": "<pre>scp file ada@mini-office:/tmp/</pre>" }, /a hostname/],
  ["a link to a machine by its name alone", { "docs/site/lab/power-ladder.html": '<p><a href="http://lab-mini:8080/">it</a></p>' }, /a hostname/],
  ["a GitHub token", { "docs/site/lab/power-ladder.html": `<p>${"gh" + "p_" + "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5"}</p>` }, /a token-like string/],
  ["a private key", { "docs/site/lab/power-ladder.html": `<pre>-----BEGIN OPENSSH ${"PRIVATE"} KEY-----</pre>` }, /a token-like string/],
  ["a secret of mixed letters and digits", { "docs/site/lab/power-ladder.html": "<p>token: Zq8vR2kLmP4xT7nW1yB5cD9fG3hJ6sQ0</p>" }, /a token-like string/],
  ["a Lab token", { "docs/site/lab/power-ladder.html": `<p>${"lab" + "_" + "0123456789abcdef".repeat(2) + "01234567"}</p>` }, /a token-like string/],
  ["a builder's token", { "docs/site/lab/power-ladder.html": `<p>${"bldr" + "_" + "fedcba9876543210".repeat(2) + "fedcba98"}</p>` }, /a token-like string/],
  ["a Join command's token", { "docs/site/lab/power-ladder.html": `<p>${"mos_enr" + "_" + "0123456789abcdef".repeat(2)}</p>` }, /a token-like string/],
  ["a hex secret", { "docs/site/lab/power-ladder.html": "<p>secret: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08</p>" }, /a token-like string/],
  ["private data in the nav", { "docs/site/nav.json": good["docs/site/nav.json"].replace('"title":"lab"', '"title":"lab at 192.168.1.20"') }, /nav\.json:1: an IP address/],
  // Links.
  ["a link to a page there is not", { "docs/site/lab/power-ladder.html": '<p><a href="../kernels/boot-twice.html">x</a></p>' }, /power-ladder\.html:1: a link that leads nowhere: \.\.\/kernels\/boot-twice\.html/],
  ["a link to a heading there is not", { "docs/site/lab/power-ladder.html": '<p><a href="../kernels/default-kernel#nowhere">x</a></p>' }, /a link that leads nowhere/],
  ["a link to a heading of its own there is not", { "docs/site/lab/power-ladder.html": '<p><a href="#nowhere">x</a></p>' }, /a link that leads nowhere: #nowhere/],
  ["a link to a section there is not", { "docs/site/lab/power-ladder.html": '<p><a href="/firmware">x</a></p>' }, /a link that leads nowhere/],
  ["a link to a file of the repository there is not", { "docs/site/lab/power-ladder.html": '<p><a href="../../adr/0099-none.md">x</a></p>' }, /a link that leads nowhere: \.\.\/\.\.\/adr\/0099-none\.md/],
  ["a link out of the repository", { "docs/site/lab/power-ladder.html": '<p><a href="../../../../../etc/hosts">x</a></p>' }, /a link that leads nowhere/],
  ["a link to no host", { "docs/site/lab/power-ladder.html": '<p><a href="https://">x</a></p>' }, /a link that leads nowhere/],
  ["a link to the Docs address's page there is not", { "docs/site/lab/power-ladder.html": '<p><a href="https://docs.omarchy-mac.org/kernels/gone">x</a></p>' }, /a link that leads nowhere/],
  ["a link to the repository's file there is not", { "docs/site/lab/power-ladder.html": '<p><a href="https://github.com/omacom/omarchy-maclab/blob/main/docs/none.md">x</a></p>' }, /a link that leads nowhere/],
  ["a link to the Docs address, written with its last dot, to a page there is not", { "docs/site/lab/power-ladder.html": '<p><a href="https://docs.omarchy-mac.org./kernels/gone">x</a></p>' }, /a link that leads nowhere/],
  ["a link to another page's heading that does not decode", { "docs/site/lab/power-ladder.html": '<p><a href="../kernels/default-kernel#%E0%A4%A">x</a></p>' }, /a link that leads nowhere/],
  ["a link to a heading of its own, after a query", { "docs/site/lab/power-ladder.html": '<p><a href="?x=1#nowhere">x</a></p>' }, /a link that leads nowhere/],
  ["a javascript: link", { "docs/site/lab/power-ladder.html": '<p><a href="javascript:alert(1)">x</a></p>' }, /a link the web takes out: javascript:alert\(1\)/],
  ["a link to another host with no scheme", { "docs/site/lab/power-ladder.html": '<p><a href="//example.org/x">x</a></p>' }, /a link the web takes out/],
  // The nav.
  ["a page missing from the nav", { "docs/site/lab/new-page.html": "<h1>New</h1>" }, /lab\/new-page\.html: not in nav\.json/],
  ["a section missing from the nav", { "docs/site/firmware/apple.html": "<h1>Apple</h1>" }, /firmware\/apple\.html: not in nav\.json/],
  ["a section in the nav twice", { "docs/site/nav.json": JSON.stringify({ sections: [...JSON.parse(nav({ kernels: ["boot-once", "default-kernel"], lab: ["power-ladder"] })).sections, { folder: "kernels", title: "Again", pages: [] }] }) }, /nav\.json: names the section kernels twice/],
  ["a page in the nav with no file", { "docs/site/nav.json": nav({ kernels: ["boot-once", "default-kernel", "gone"], lab: ["power-ladder"] }) }, /nav\.json: names kernels\/gone, which has no page/],
  ["a nav.json that does not parse", { "docs/site/nav.json": "{sections: []" }, /nav\.json: not JSON/],
  ["a nav.json the nav reader refuses", { "docs/site/nav.json": JSON.stringify({ sections: [{ folder: "Kernels", title: "x", pages: [] }] }) }, /nav\.json: not a nav/],
  ["a page the web never shows", { "docs/site/kernels/Boot_Once.html": "<h1>x</h1>" }, /kernels\/Boot_Once\.html: the web never shows it/],
  ["a file that is not a page", { "docs/site/kernels/notes.txt": "x" }, /kernels\/notes\.txt: the web never shows it/],
  ["a page in a folder of a section", { "docs/site/kernels/old/boot-once.html": "<h1>x</h1>" }, /kernels\/old: the web never shows it/],
  ["a section named as the search page", { "docs/site/search/how.html": "<h1>x</h1>" }, /search: the web never shows it/],
  ["a page larger than the web shows", { "docs/site/lab/power-ladder.html": `<p>${"x".repeat(1024 * 1024)}</p>` }, /power-ladder\.html: the web never shows it/],
  // The HTML.
  ["an element never closed", { "docs/site/lab/power-ladder.html": "<p>one</p>\n<blockquote><p>two</p>" }, /power-ladder\.html:2: <blockquote> is never closed/],
  ["an end tag with nothing open", { "docs/site/lab/power-ladder.html": "<p>one</b></p>" }, /power-ladder\.html:1: <\/b> closes nothing that is open/],
  ["headings closed crosswise", { "docs/site/lab/power-ladder.html": "<h2>one</h3>" }, /<h2> is never closed/],
  ["a reference to a character there is not", { "docs/site/lab/power-ladder.html": "<p>a &bogus; b</p>" }, /power-ladder\.html:1: not valid HTML/],
  ["a list that holds other than items", { "docs/site/lab/power-ladder.html": "<ul><p>wrong</p></ul>" }, /<p> within <ul>, which holds only <li>/],
  ["a description list with no term", { "docs/site/lab/power-ladder.html": "<dl><dd>none</dd></dl>" }, /<dl> holds groups of <dt> then <dd>/],
  ["an item outside a list", { "docs/site/lab/power-ladder.html": "<li>alone</li>" }, /<li> outside <ol> or <ul> is taken out by the web/],
  ["a script", { "docs/site/lab/power-ladder.html": "<p>x</p><script>alert(1)</script>" }, /power-ladder\.html:1: <script> is taken out by the web/],
  ["an image", { "docs/site/lab/power-ladder.html": '<p><img src="x.png" alt="x"></p>' }, /<img> is taken out by the web/],
  // Charts.
  ["a chart the schema refuses", { "docs/site/kernels/default-kernel.html": `<h1>x</h1><lab-chart>${chart.replace('"line"', '"pie"')}</lab-chart>` }, /default-kernel\.html: chart 1 is not a chart: type/],
  ["a chart that is not JSON", { "docs/site/kernels/default-kernel.html": "<h1>x</h1><lab-chart>{type: line}</lab-chart>" }, /chart 1 is not JSON/],
  // Commands: one to a copyable block.
  ["two commands in one copyable block", { "docs/site/kernels/default-kernel.html": '<h1>x</h1>\n<lab-code prompt="$">lab builder add spare\nlab builder remove spare</lab-code>' }, /default-kernel\.html:2: a <lab-code> block holds 2 commands/],
  ["two commands joined by && in one copyable block", { "docs/site/kernels/default-kernel.html": '<h1>x</h1><lab-code prompt="$">lab lease m1air &amp;&amp; lab run m1air</lab-code>' }, /a <lab-code> block holds 2 commands/],
  ["a copyable block with no command", { "docs/site/kernels/default-kernel.html": '<h1>x</h1><lab-code prompt="$">  </lab-code>' }, /a <lab-code> block holds no command/],
])("refuses %s", async (_, change, problem) => {
  write({ ...good, ...change });
  const problems = await check();
  expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(problem)]));
});

test("counts a command continued with a backslash as one, and output in <pre><code> as none", async () => {
  expect(commandCount("lab run m1air \\\n  --kernel k.tar.zst\n")).toBe(1);
  expect(commandCount("lab status\n\nlab jobs")).toBe(2);
  write({
    ...good,
    "docs/site/lab/power-ladder.html":
      '<h1>x</h1><lab-code prompt="$">lab run m1air \\\n  --kernel k.tar.zst</lab-code><pre><code>job j1 queued\njob j1 passed</code></pre>',
  });
  expect(await check()).toEqual([]);
});

test.each<[string, string, number]>([
  ["a pipe", "curl -fsSL https://lab.omarchy-mac.org/install/lab | LAB_NO_PROMPT=1 bash", 1],
  ["a redirection", "bin/labd >log 2>&1", 1],
  ["a line continued", "lab run m1air \\\n  --kernel k.tar.zst", 1],
  ["separators inside double quotes", 'lab exclude j1 --reason "the AP went; down && up || not"', 1],
  ["separators inside single quotes", "echo 'a; b && c || d'", 1],
  ["an escaped separator", "find . -exec ls {} \\;", 1],
  ["two lines", "lab status\nlab jobs", 2],
  ["a semicolon", "lab status; lab jobs", 2],
  ["background", "lab status & lab jobs", 2],
  ["a redirection continued", "lab status 2>\\\n&1", 1],
  ["a pipe of both streams", "lab status |& less", 1],
  ["&& continued", "lab status &\\\n& lab jobs", 2],
  ["background after an escaped >", "echo \\>& lab jobs", 2],
  ["escaped ampersand", "echo a\\&b", 1],
  ["quoted ampersand", "echo 'a & b'", 1],
  ["redirect both streams", "lab status &>log", 1],
  ["&&", "lab lease m1air && lab run m1air", 2],
  ["||", "lab gate k || lab jobs", 2],
  ["a backslash then a space before the line's end", "lab status \\ \nlab jobs", 2],
  ["a doubled backslash before the line's end", "lab status \\\\\nlab jobs", 2],
  ["a word joined across a continuation", "lab sta\\\ntus", 1],
])("counts commands: %s", (_, text, count) => {
  expect(commandCount(text)).toBe(count);
});

test.each<[string, string, RegExp]>([
  ["&& split by a line continuation", "lab lease m1air &\\\n& lab run m1air", /ends in &, \| or ; before its backslash/],
  ["an apostrophe in double quotes, then & split by a continuation", "printf \"don't\" &\\\n& printf second", /ends in &, \| or ; before its backslash/],
  ["a pipe before a continuation", "lab jobs |\\\n  head", /ends in &, \| or ; before its backslash/],
  ["a comment", "pnpm docs # then open it", /holds a # comment/],
  ["a comment line within a continued command", "lab run m1air \\\n  # the kernel \\\n  --kernel k.tar.zst", /holds a # comment/],
  ["a comment after a continued line", "lab status \\\n# don't go on\nlab jobs", /holds a # comment/],
  ["two commands", "lab status\nlab jobs", /holds 2 commands/],
])("refuses a copyable block with %s", (_, text, problem) => {
  expect(commandProblem(text)).toMatch(problem);
});

test.each<[string]>([
  ["curl -fsSL https://lab.omarchy-mac.org/install/lab | bash"],
  ["curl -fsSL https://lab.omarchy-mac.org/install/lab | LAB_NO_PROMPT=1 bash"],
  ["lab run m1air \\\n  --kernel k.tar.zst"],
  ['lab exclude j1 --reason "the access point\'s fault; not the kernel\'s"'],
  ["git clone https://github.com/omacom/omarchy-maclab#readme"],
])("takes the copyable block %s", (text) => {
  expect(commandProblem(text)).toBeUndefined();
});

test("refuses a page that is a link, whatever it points at", async () => {
  write(good);
  symlinkSync(join(site, "kernels", "boot-once.html"), join(site, "lab", "linked.html"));
  expect(await check()).toEqual(["docs/site/lab/linked.html: the web never shows it: not a regular file"]);
});

test("names where each problem is, and never the private data itself in full", async () => {
  write({ ...good, "docs/site/lab/power-ladder.html": "<h1>x</h1>\n\n<p>From 192.168.1.20 as bob@example.org.</p>" });
  const problems = await check();
  expect(problems).toEqual([
    "docs/site/lab/power-ladder.html:3: an IP address (192…)",
    "docs/site/lab/power-ladder.html:3: an e-mail address (bob…)",
  ]);
});

test("finds no private data where there is none", () => {
  for (const text of [
    "omarchy-mac.org, docs.omarchy-mac.org and lab.omarchy-mac.org",
    "pnpm@11.29.1 and actions/checkout@v5",
    "version 4.0.2, Linux 7.3.0-11, 23.20.95.0.40.50.92",
    "settings.local.json",
    "std::vector and 12:30:45",
    "TestBenchProgramsAreBuiltOnlyFromTheirPins",
    "fix-macsmc-optional-battery-properties",
    "https://github.com/omacom/omarchy-maclab/commit/7e4c6c28a3f1e0b2d4c6e8f0a1b3c5d7e9f1a2b4",
    "http://localhost:3000/ and http://127.0.0.1:3000/ and ::1",
    "ssh into the Mac, or use ssh to reach it; ssh -p 22 omarchy; ssh-keygen -t ed25519",
    "hostname: omarchy; the hostname is yours",
    "Enable SSH access. Use SSH keys. Give ssh access.",
  ]) {
    expect(privateData(text)).toEqual([]);
  }
});

// It writes 2,001 pages and then 20 MB, which takes longer than vitest's
// default five seconds on a busy runner.
test("refuses more files or bytes than labd publishes", { timeout: 30_000 }, async () => {
  write({ ...good, ...Object.fromEntries(Array.from({ length: 2001 }, (_, n) => [`docs/site/lab/page-${n}.html`, "<p>x</p>"])) });
  expect((await check()).filter((problem) => problem.startsWith("docs/site:"))).toEqual(["docs/site: 2006 files: labd publishes at most 2000"]);
  rmSync(join(site, "lab"), { recursive: true });
  write({ ...good, ...Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`docs/site/lab/page-${n}.html`, `<p>${"x".repeat(1_048_000)}</p>`])) });
  expect(await check()).toEqual(expect.arrayContaining([expect.stringMatching(/^docs\/site: \d+ bytes: labd publishes at most 20000000$/)]));
});

test("takes a link to a file git does not track for one that leads nowhere", async () => {
  write({ ...good, "web/node_modules/x/README.md": "x", "docs/site/lab/power-ladder.html": '<p><a href="../../../web/node_modules/x/README.md">x</a> <a href="../../spec/spec.md">y</a></p>' });
  execFileSync("git", ["init", "--quiet"], { cwd: repository });
  execFileSync("git", ["add", "docs"], { cwd: repository });
  expect(await check()).toEqual(["docs/site/lab/power-ladder.html:1: a link that leads nowhere: ../../../web/node_modules/x/README.md"]);
});

test("never prints the private data a link holds", async () => {
  const secret = "Zq8vR2kLmP4xT7nW1yB5cD9fG3hJ6sQ0";
  write({ ...good, "docs/site/lab/power-ladder.html": `<p><a href="mailto:bob@example.org">Bob</a> <a href="../kernels/gone?key=${secret}">x</a></p>` });
  const said = (await check()).join("\n");
  expect(said).toMatch(/a link the web takes out: mailto:<e-mail address>/);
  expect(said).toMatch(/a link that leads nowhere: \.\.\/kernels\/gone\?key=<token-like string>/);
  expect(said).not.toContain("bob@example.org");
  expect(said).not.toContain(secret);
});

test("never prints the private data a file's name holds", async () => {
  const token = "lab" + "_" + "0123456789abcdef".repeat(2) + "01234567";
  write({ ...good, [`docs/site/lab/${token}.txt`]: "x" });
  const said = (await check()).join("\n");
  expect(said).toContain("docs/site/lab/<token-like string>.txt: the web never shows it");
  expect(said).not.toContain(token);
});

test("reads a long page in time linear in its length", () => {
  const started = performance.now();
  privateData(`<pre>${" ".repeat(64_000)}ssh ${"\t".repeat(64_000)}hostname: ${" ".repeat(64_000)}x</pre>`);
  expect(performance.now() - started).toBeLessThan(500);
});
