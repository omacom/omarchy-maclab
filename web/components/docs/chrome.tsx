import type { ReactNode } from "react";
import { DocsHeader } from "./docs-header";

// What every page of the Docs address is drawn in: a way past the top bar,
// and the top bar. Nothing here signs anyone in or sets a cookie.
export function DocsChrome({ base, lab, children }: { base: string; lab: string; children: ReactNode }) {
  return (
    <>
      <a href="#_content" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:rounded-md focus:bg-surface-raised focus:px-3 focus:py-2">
        Skip to the page
      </a>
      <DocsHeader base={base} lab={lab} />
      {children}
    </>
  );
}
