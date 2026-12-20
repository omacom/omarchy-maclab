// The web's types of labd's API, written from the contract, api/openapi.yaml,
// into lib/labd/contract.ts: the shape of every route the web calls, what it
// takes and what it answers, and the routes the read relay passes on.
//
//   node scripts/contract.mjs           writes lib/labd/contract.ts
//   node scripts/contract.mjs --check   fails if lib/labd/contract.ts is not
//                                       what the contract makes
//
// `pnpm build` and `pnpm typecheck` check first, so a change to the contract
// that is not written here again stops the web's build.
//
// labd writes the contract from its Go types (internal/server/contract.go),
// with the few parts of JSON Schema those need: type (one, or a list with
// "null"), properties, required, additionalProperties, items, anyOf and $ref.
// Anything else in a schema is refused here, so that a new part of the
// contract is never read as something it is not.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";

const web = join(import.meta.dirname, "..");

const { values } = parseArgs({
  options: {
    check: { type: "boolean", default: false },
    // For the tests: another contract, and another file to write or check.
    contract: { type: "string", default: join(web, "..", "api", "openapi.yaml") },
    out: { type: "string", default: join(web, "lib", "labd", "contract.ts") },
  },
});

// A path parameter that takes the rest of the path, slashes and all, as Go's
// {name...} does: the contract says so in its description.
const restOfPath = "The rest of the path, its slashes with it.";

const methods = ["get", "post", "put", "patch", "delete"];

// Who may call a route, with what: the web calls with a person's pass, with
// its own pass for its own calls (/api/web/), or with none.
const credentials = ["none", "Lab token", "Web pass", "either", "the web's own pass"];

// The parts of a schema the types are made from; the rest only describe.
const read = new Set(["type", "properties", "required", "additionalProperties", "items", "anyOf", "$ref"]);
const said = new Set(["description", "format"]);

const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const key = (name) => (identifier.test(name) ? name : JSON.stringify(name));
const comment = (text, indent) => (text ? `${indent}/** ${text.replaceAll("*/", "*\\/")} */\n` : "");

function fail(message) {
  console.error(`contract: ${message}`);
  process.exit(1);
}

// The TypeScript type of a schema, at an indent.
function typeOf(schema, where, indent = "") {
  if (schema === undefined || schema === true) return "unknown";
  for (const part of Object.keys(schema)) {
    if (!read.has(part) && !said.has(part)) fail(`${where}: "${part}" is no part of a schema this script reads`);
  }
  if (schema.$ref) {
    const name = /^#\/components\/schemas\/([A-Za-z0-9_]+)$/.exec(schema.$ref)?.[1];
    if (!name) fail(`${where}: a $ref to ${schema.$ref}`);
    return `Schemas[${JSON.stringify(name)}]`;
  }
  if (schema.anyOf) return schema.anyOf.map((s, i) => typeOf(s, `${where}.anyOf[${i}]`, indent)).join(" | ");
  if (schema.type === undefined) return "unknown";
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return types.map((type) => oneType(type, schema, where, indent)).join(" | ");
}

function oneType(type, schema, where, indent) {
  switch (type) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array": {
      const item = typeOf(schema.items, `${where}.items`, indent);
      return /^[A-Za-z]+$|^Schemas\["[A-Za-z0-9_]+"\]$/.test(item) ? `${item}[]` : `(${item})[]`;
    }
    case "object":
      return objectOf(schema, where, indent);
    default:
      fail(`${where}: type ${type}`);
  }
}

function objectOf(schema, where, indent) {
  const required = new Set(schema.required ?? []);
  const inner = `${indent}  `;
  const lines = Object.entries(schema.properties ?? {}).map(
    ([name, s]) =>
      `${comment(s?.description, inner)}${inner}${key(name)}${required.has(name) ? "" : "?"}: ${typeOf(s, `${where}.${name}`, inner)};\n`,
  );
  const more = schema.additionalProperties;
  if (more !== false) {
    // Members beside the named ones may hold anything the named ones do.
    const each = lines.length || more === undefined || more === true ? "unknown" : typeOf(more, `${where}.*`, inner);
    lines.push(`${inner}[member: string]: ${each};\n`);
  }
  return lines.length ? `{\n${lines.join("")}${indent}}` : "Record<string, never>";
}

// What a route answers when it succeeds, and how the client reads it.
function answerOf(op, where) {
  const ok = op.responses?.["200"];
  if (!ok) fail(`${where}: no 200 answer`);
  const content = ok.content ?? {};
  const kinds = Object.keys(content);
  if (kinds.length !== 1) fail(`${where}: ${kinds.length} kinds of answer`);
  const [kind] = kinds;
  const tells = Object.keys(ok.headers ?? {});
  if (kind === "application/json") return { media: "json", tells, type: typeOf(content[kind].schema, `${where}.answer`, "    ") };
  if (kind === "text/event-stream") return { media: "stream", tells, type: "never" };
  if (kind.startsWith("text/")) return { media: "text", tells, type: "string" };
  return { media: "bytes", tells, type: "Uint8Array" };
}

function bodyOf(op, where) {
  if (!op.requestBody) return "undefined";
  const content = op.requestBody.content ?? {};
  if (Object.keys(content).join() !== "application/json") fail(`${where}: a body that is not JSON`);
  const type = typeOf(content["application/json"].schema, `${where}.body`, "    ");
  return op.requestBody.required ? type : `${type} | undefined`;
}

// A parameter is a string, a number or a boolean, as its schema says: each
// is written into the path or the query as text.
const parameterParts = new Set(["name", "in", "required", "schema", "description"]);

function paramsOf(op, where, place) {
  const ps = (op.parameters ?? []).filter((p) => p.in === place);
  for (const p of op.parameters ?? []) {
    if (p.in !== "path" && p.in !== "query") fail(`${where}: a parameter in ${p.in}`);
    for (const part of Object.keys(p)) {
      if (!parameterParts.has(part)) fail(`${where}: ${p.name}: "${part}" is no part of a parameter this script reads`);
    }
    if (p.in === "path" && p.required !== true) fail(`${where}: {${p.name}} is in the path and not required`);
    const type = typeOf(p.schema, `${where}.${p.name}`);
    if (!/^(string|number|boolean)( \| (string|number|boolean))*$/.test(type)) fail(`${where}: ${p.name} is a ${type}`);
  }
  if (!ps.length) return "Record<string, never>";
  const fields = ps
    .map((p) => `      ${key(p.name)}${p.required ? "" : "?"}: ${typeOf(p.schema, `${where}.${p.name}`)};\n`)
    .join("");
  return `{\n${fields}    }`;
}

// The route as labd registers it: a parameter that takes the rest of the path
// is written {name...}.
function templateOf(path, op) {
  const rest = (op.parameters ?? []).filter((p) => p.in === "path" && p.description === restOfPath).map((p) => p.name);
  let template = path;
  for (const name of rest) {
    if (!template.endsWith(`/{${name}}`)) fail(`${path}: {${name}} takes the rest of the path and is not last`);
    template = `${template.slice(0, -name.length - 2)}{${name}...}`;
  }
  return template;
}

const text = readFileSync(values.contract, "utf8");
const contract = parse(text);
if (contract?.openapi !== "3.1.0") fail(`${values.contract} is no OpenAPI 3.1 document`);

const schemas = Object.entries(contract.components?.schemas ?? {})
  .map(([name, s]) => `${comment(s?.description, "  ")}  ${key(name)}: ${typeOf(s, name, "  ")};\n`)
  .join("");

const routes = [];
for (const [path, item] of Object.entries(contract.paths ?? {})) {
  for (const method of Object.keys(item)) {
    if (!methods.includes(method)) fail(`${path}: ${method}`);
    const op = item[method];
    const name = `${method.toUpperCase()} ${templateOf(path, op)}`;
    const answer = answerOf(op, name);
    routes.push({
      name,
      summary: op.summary,
      credential: op["x-lab-credential"],
      relay: op["x-lab-relay"] === true,
      params: paramsOf(op, name, "path"),
      query: paramsOf(op, name, "query"),
      body: bodyOf(op, name),
      answer,
    });
  }
}
routes.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
for (const r of routes) {
  if (!credentials.includes(r.credential)) fail(`${r.name}: credential ${r.credential}`);
  if (r.relay && !r.name.startsWith("GET ")) fail(`${r.name}: the read relay passes on GETs alone`);
}

const routeTypes = routes
  .map(
    (r) =>
      `${comment(r.summary, "  ")}  ${JSON.stringify(r.name)}: {\n` +
      `    params: ${r.params};\n` +
      `    query: ${r.query};\n` +
      `    body: ${r.body};\n` +
      `    answer: ${r.answer.type};\n` +
      `  };\n`,
  )
  .join("");

const routeFacts = routes
  .map(
    (r) =>
      `  ${JSON.stringify(r.name)}: { credential: ${JSON.stringify(r.credential)}, media: ${JSON.stringify(r.answer.media)}, relay: ${r.relay}, tells: [${r.answer.tells.map((h) => JSON.stringify(h)).join(", ")}] },\n`,
  )
  .join("");

const out = `// Written by scripts/contract.mjs from api/openapi.yaml: never by hand. After
// a change to labd's contract, run \`pnpm --filter web contract\`.

// The contract this was written from: any change to it, a word included,
// asks for this file to be written again.
export const contractSHA256 = "${createHash("sha256").update(text).digest("hex")}";

// The shapes of labd's answers and of what it reads, by the names of its Go types.
export type Schemas = {
${schemas}};

// Every route of labd the web calls, as labd registers it: its path's
// parameters, its query, the body it reads and what it answers.
export type Routes = {
${routeTypes}};

export type Route = keyof Routes;

// How each route is called: the credential it takes, how its answer is read,
// whether the read relay passes it on for a browser, and the headers of its
// answer that say more.
export const routes: {
  readonly [R in Route]: {
    readonly credential: ${credentials.map((c) => JSON.stringify(c)).join(" | ")};
    readonly media: "json" | "text" | "bytes" | "stream";
    readonly relay: boolean;
    readonly tells: readonly string[];
  };
} = {
${routeFacts}};
`;

if (values.check) {
  let now = "";
  try {
    now = readFileSync(values.out, "utf8");
  } catch {}
  if (now !== out) {
    fail(`${values.out} is not what ${values.contract} makes: run \`pnpm --filter web contract\` and commit what it writes`);
  }
} else {
  writeFileSync(values.out, out);
}
