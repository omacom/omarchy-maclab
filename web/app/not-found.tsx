import { headers } from "next/headers";
import { DocsChrome } from "@/components/docs/chrome";
import { DocsNotFound } from "@/components/docs/not-found";
import { LabNotFound } from "@/components/lab-not-found";
import { docsRequest } from "@/lib/docs/request";
import { notFoundOf } from "@/lib/not-found";

// The page every "not found" the server answers is drawn from. The proxy sends
// a page it knows to be not found here (lib/not-found.ts), so that the answer
// is this page from its first byte: a notFound() thrown while a page renders
// would leave Next an empty document for the browser to fill in. It says
// which address's page it is.
export default async function NotFound() {
  if ((await headers()).get(notFoundOf) !== "docs") return <LabNotFound />;
  const { base, lab } = await docsRequest();
  return (
    <DocsChrome base={base} lab={lab}>
      <DocsNotFound />
    </DocsChrome>
  );
}
