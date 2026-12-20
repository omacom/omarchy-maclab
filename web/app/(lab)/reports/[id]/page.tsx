import { permanentRedirect } from "next/navigation";

// An old report link, /reports/{id}, opens the report at its new address,
// where labd decides who may see it: a Maintainer still sees a Hidden
// report, and to anyone else it is not found, as an unknown one is. Its
// deletion link, /reports/{id}/deletion, stays labd's own page.
export default async function OldReportLink({ params }: PageProps<"/reports/[id]">) {
  const { id } = await params;
  permanentRedirect(`/results/reports/${encodeURIComponent(id)}`);
}
