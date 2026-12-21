import { headers } from "next/headers";
import { DocsChrome } from "@/components/docs/chrome";
import { DocsNotFound } from "@/components/docs/not-found";
import { LabNotFound } from "@/components/lab-not-found";
import { onDocsAddress } from "@/lib/docs/address";
import { docsRequest } from "@/lib/docs/request";
import { notFoundOf } from "@/lib/not-found";

// The Docs address serves docs at its root. The Lab address also previews
// them under /docs, which the proxy marks on its rewrite.
export async function isDocsMiss() {
  const request = await headers();
  return onDocsAddress(request.get("host")) || request.get(notFoundOf) === "docs";
}

export default async function NotFound() {
  if (!(await isDocsMiss())) return <LabNotFound />;
  const { base, lab } = await docsRequest();
  return (
    <DocsChrome base={base} lab={lab}>
      <DocsNotFound />
    </DocsChrome>
  );
}
