import { headers } from "next/headers";
import { cache } from "react";
import { docsBase, labAddress, onDocsAddress } from "./address";
import { readDocs } from "./folder";

// What a docs page needs to know of its request: the path the docs are under
// here, and where the Lab | Docs switch goes.
export const docsRequest = cache(async () => {
  const host = (await headers()).get("host");
  return { base: docsBase(host), lab: onDocsAddress(host) ? labAddress : "/" };
});

// The pages, read once for a request.
export const docsForRequest = cache(readDocs);
