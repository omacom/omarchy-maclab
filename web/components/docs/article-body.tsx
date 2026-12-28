import type { Root } from "hast";
import { type Components, toJsxRuntime } from "hast-util-to-jsx-runtime";
import Link from "@/components/link";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { Kbd } from "@/components/ui/kbd";
import { Callout, Chart, Command } from "./lab-elements";

// A page's cleaned tree (lib/docs/article.ts), drawn as React elements in the
// design's type: never through HTML text.

const prose = "max-w-(--prose-width) text-article";

const components = {
  h1: (props) => <h1 className="mb-1 text-article-title font-medium" {...props} />,
  h2: (props) => <h2 className="mt-6 mb-2 scroll-mt-6 text-section font-medium" {...props} />,
  h3: (props) => <h3 className="mt-5 mb-2 scroll-mt-6 text-panel font-medium" {...props} />,
  h4: (props) => <h4 className="mt-4 mb-1 text-ui font-medium" {...props} />,
  p: (props) => <p className={`my-2 ${prose}`} {...props} />,
  ul: (props) => <ul className={`my-2 list-disc pl-6 ${prose}`} {...props} />,
  ol: (props) => <ol className={`my-2 list-decimal pl-6 ${prose}`} {...props} />,
  li: (props) => <li className="my-1 pl-1" {...props} />,
  dl: (props) => <dl className={`my-2 ${prose}`} {...props} />,
  dt: (props) => <dt className="mt-2 font-medium" {...props} />,
  dd: (props) => <dd className="pl-4" {...props} />,
  blockquote: (props) => <blockquote className={`my-3 border-l-2 pl-4 text-ink-secondary ${prose}`} {...props} />,
  pre: (props) => <pre tabIndex={0} className="my-3 max-w-(--prose-width) overflow-x-auto rounded-md border bg-panel-code px-4 py-3 font-mono text-id" {...props} />,
  code: (props) => <code className="font-mono text-id" {...props} />,
  kbd: (props) => <Kbd {...props} />,
  hr: () => <hr className="my-6 max-w-(--prose-width) border-rule-panel" />,
  table: (props) => (
    <div className="my-3 max-w-full overflow-x-auto">
      <table className="border-collapse text-ui" {...props} />
    </div>
  ),
  th: (props) => <th className="border-b border-rule-panel px-3 py-2 text-left font-medium text-ink-secondary" {...props} />,
  td: (props) => <td className="border-b border-rule-grid px-3 py-2" {...props} />,
  caption: (props) => <caption className="pb-2 text-left text-caption text-ink-secondary" {...props} />,
  summary: (props) => <summary className="cursor-pointer font-medium" {...props} />,
  details: (props) => <details className={`my-3 ${prose}`} {...props} />,
  a: ({ href, ...props }) => {
    const className = "text-link underline underline-offset-2 hover:text-link-hover";
    if (typeof href === "string" && href.startsWith("/")) return <Link href={href} className={className} {...props} />;
    if (typeof href === "string" && /^https?:/i.test(href)) return <a href={href} rel="noreferrer" className={className} {...props} />;
    // A link the sanitiser took the address from is its text alone.
    if (typeof href !== "string") return <span {...props} />;
    return <a href={href} className={className} {...props} />;
  },
  "lab-callout": (props: { kind?: string; children?: React.ReactNode }) => <Callout {...props} />,
  "lab-code": (props: { prompt?: string; children?: React.ReactNode }) => <Command {...props} />,
  "lab-chart": (props: { json?: string; number?: number }) => <Chart {...props} />,
} as Components;

export function ArticleBody({ tree }: { tree: Root }) {
  return toJsxRuntime(tree, { Fragment, jsx, jsxs, components, passKeys: true });
}
