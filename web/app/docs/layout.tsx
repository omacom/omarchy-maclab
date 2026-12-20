import type { Metadata } from "next";
import { DocsChrome } from "@/components/docs/chrome";
import { docsRequest } from "@/lib/docs/request";

export const metadata: Metadata = {
  title: { default: "Omarchy Mac Docs", template: "%s · Omarchy Mac Docs" },
};

// The Docs address's pages. Nothing here signs anyone in or sets a cookie.
export default async function DocsLayout({ children }: LayoutProps<"/docs">) {
  const { base, lab } = await docsRequest();
  return (
    <DocsChrome base={base} lab={lab}>
      {children}
    </DocsChrome>
  );
}
