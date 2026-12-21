import Link from "@/components/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JobFilters } from "@/components/jobs/filters";
import { JobsTable } from "@/components/jobs/jobs-table";
import { LiveRefresh } from "@/components/live-refresh";
import { NotAnswered, SignInFirst } from "@/components/refused";
import { choices, narrow, query, readFilters } from "@/lib/jobs/list";
import { load } from "./data";

export const metadata: Metadata = { title: "Jobs · Omarchy Mac Lab" };

// Jobs: every job the viewer sees, for M team and up. labd answers the
// latest of one Mac or of all; the other filters narrow that answer.
export default async function JobsPage({ searchParams }: PageProps<"/jobs">) {
  const filters = readFilters(await searchParams);
  const answer = await load(filters.mac);
  if (answer.kind === "not-found") notFound();
  if (answer.kind === "sign-in") return <SignInFirst />;
  const jobs = answer.kind === "ok" ? answer.data : [];
  const shown = narrow(jobs, filters);
  // The pickers offer every Mac and person, not only the Mac shown's.
  const every = filters.mac ? await load() : answer;
  const { macs, people } = choices(every.kind === "ok" ? every.data : jobs);
  const filtered = query({ ...filters, sort: "asked" }) !== "";
  return (
    <main className="mx-auto grid max-w-6xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <LiveRefresh kinds={["job"]} />
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-page-title">Jobs</h1>
        {answer.kind === "ok" ? (
          <Link className="text-link underline" href={filters.mac ? `/boot?mac=${encodeURIComponent(filters.mac)}` : "/boot"}>
            Boot a kernel
          </Link>
        ) : null}
        <span className="text-ink-secondary" aria-live="polite">
          {shown.length === jobs.length ? `${jobs.length} shown` : `${shown.length} of ${jobs.length} shown`}
        </span>
      </div>
      {/* A new address, Back included, sets the pickers afresh. */}
      <JobFilters key={query(filters)} filters={filters} macs={macs} people={people} />
      {answer.kind === "error" ? <NotAnswered sentence={answer.sentence} /> : null}
      {answer.kind === "ok" && shown.length > 0 ? <JobsTable jobs={shown} /> : null}
      {answer.kind === "ok" && shown.length === 0 ? (
        <p className="text-muted-foreground">
          {jobs.length === 0
            ? filters.mac
              ? `No job has run on ${filters.mac} yet.`
              : "No job has run yet."
            : filtered
              ? "No job fits these filters."
              : "No job has run yet."}
        </p>
      ) : null}
    </main>
  );
}
