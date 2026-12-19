import type { Metadata } from "next";
import { DocsHeader } from "@/components/docs/docs-header";
import { docsRequest } from "@/lib/docs/request";

export const metadata: Metadata = {
  title: { default: "Omarchy Mac Docs", template: "%s · Omarchy Mac Docs" },
};

// The Docs address's pages. Nothing here signs anyone in or sets a cookie.
export default async function DocsLayout({ children }: LayoutProps<"/docs">) {
  const { base, lab } = await docsRequest();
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
