import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { lastChanged, readDocs, readPage } from "./folder";

// realpath as it is, unless a test makes it fail as macOS can while labd
// renames a new link over current.
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, realpath: vi.fn(fs.realpath) };
});
const fails = (code: string) => Object.assign(new Error(`${code}: realpath`), { code });

let root: string;
const pages = (docs: Awaited<ReturnType<typeof readDocs>>) => docs.nav.pages.map(({ section, page }) => `${section}/${page}`);

// A set of pages as labd publishes one: a folder per commit.
function publish(name: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, name, path, ".."), { recursive: true });
    writeFileSync(join(root, name, path), text);
  }
  return join(root, name);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lab-docs-"));
});

afterEach(() => {
  vi.mocked(realpath).mockReset();
  delete process.env.LAB_DOCS_DIR;
  rmSync(root, { recursive: true, force: true });
});

test("lists only regular files no larger than a page, by names a path may take", async () => {
  const folder = publish("one", {
    "kernels/boot-once.html": "<h1>Boot once</h1>",
    "kernels/too-large.html": "x".repeat(1024 * 1024 + 1),
    "kernels/Not_A_Name.html": "<p>x</p>",
    "kernels/notes.txt": "x",
    "elsewhere/secret.html": "<p>secret</p>",
  });
  symlinkSync(join(folder, "elsewhere", "secret.html"), join(folder, "kernels", "linked.html"));
  symlinkSync(join(folder, "elsewhere"), join(folder, "linked-folder"));
  process.env.LAB_DOCS_DIR = folder;

  const docs = await readDocs();
  expect(pages(docs)).toEqual(["elsewhere/secret", "kernels/boot-once"]);
  expect(await readPage(docs.folder, { section: "kernels", page: "too-large" }, "")).toBeUndefined();
  expect(await readPage(docs.folder, { section: "kernels", page: "linked" }, "")).toBeUndefined();
  expect((await readPage(docs.folder, { section: "kernels", page: "boot-once" }, ""))?.title).toBe("Boot once");
});

test("reads one published set for a request, whatever is swapped in meanwhile", async () => {
  publish("1", { "kernels/boot-once.html": "<h1>First</h1>" });
  publish("2", { "kernels/default-kernel.html": "<h1>Second</h1>" });
  symlinkSync(join(root, "1"), join(root, "current"));
  process.env.LAB_DOCS_DIR = join(root, "current");

  const docs = await readDocs();
  symlinkSync(join(root, "2"), join(root, "next"));
  renameSync(join(root, "next"), join(root, "current"));

  expect(pages(docs)).toEqual(["kernels/boot-once"]);
  expect((await readPage(docs.folder, { section: "kernels", page: "boot-once" }, ""))?.title).toBe("First");
  expect(pages(await readDocs())).toEqual(["kernels/default-kernel"]);
});

test("gives the day a page's file was written, outside a checkout", async () => {
  const folder = publish("one", { "kernels/boot-once.html": "<h1>Boot once</h1>" });
  expect(await lastChanged(folder, join(folder, "kernels", "boot-once.html"))).toBe(new Date().toISOString().slice(0, 10));
  expect(await lastChanged(folder, join(folder, "kernels", "none.html"))).toBeUndefined();
});

test("follows current again when it is swapped as the request follows it", async () => {
  publish("1", { "kernels/boot-once.html": "<h1>First</h1>" });
  publish("2", { "kernels/default-kernel.html": "<h1>Second</h1>" });
  symlinkSync(join(root, "1"), join(root, "current"));
  process.env.LAB_DOCS_DIR = join(root, "current");
  vi.mocked(realpath).mockImplementationOnce(async () => {
    symlinkSync(join(root, "2"), join(root, "next"));
    renameSync(join(root, "next"), join(root, "current"));
    throw fails("EINVAL");
  });

  const docs = await readDocs();
  expect(docs.folder).toBe(await realpath(join(root, "2")));
  expect(pages(docs)).toEqual(["kernels/default-kernel"]);
});

test("fails a request whose current cannot be followed, never reading through the link", async () => {
  publish("1", { "kernels/boot-once.html": "<h1>First</h1>" });
  symlinkSync(join(root, "1"), join(root, "current"));
  process.env.LAB_DOCS_DIR = join(root, "current");
  vi.mocked(realpath).mockRejectedValue(fails("EINVAL"));
  await expect(readDocs()).rejects.toThrow(/cannot be followed/);

  vi.mocked(realpath).mockReset();
  symlinkSync(join(root, "gone"), join(root, "dangling"));
  process.env.LAB_DOCS_DIR = join(root, "dangling");
  await expect(readDocs()).rejects.toThrow(/cannot be followed/);
});

test("reads a folder that is no link as it is, and none at all as no pages", async () => {
  const folder = publish("site", { "kernels/boot-once.html": "<h1>Boot once</h1>" });
  process.env.LAB_DOCS_DIR = folder;
  vi.mocked(realpath).mockRejectedValueOnce(fails("EINVAL"));
  expect(pages(await readDocs())).toEqual(["kernels/boot-once"]);

  process.env.LAB_DOCS_DIR = join(root, "none");
  expect(pages(await readDocs())).toEqual([]);
});
