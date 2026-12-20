// The docs check (lib/docs/check.ts) on the repository's docs pages, or on
// the folder named: `pnpm --filter web docs-check [folder]`. It runs on Node
// alone, with no build of the web: Node reads TypeScript by taking its types
// out, and this finds the .ts file an import with no extension names, as the
// web's bundler does.
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.endsWith(".ts")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const folder = resolve(process.argv[2] ?? join(repository, "docs", "site"));
const { checkDocs } = await import("../lib/docs/check.ts");
const problems = await checkDocs(folder, repository);
for (const problem of problems) console.log(problem);
console.log(problems.length === 0 ? `docs check: ${folder} passes` : `docs check: ${problems.length} problems`);
process.exitCode = problems.length === 0 ? 0 : 1;
