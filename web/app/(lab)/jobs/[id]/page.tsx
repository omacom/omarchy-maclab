import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JobView } from "@/components/jobs/job-view";
import { LiveRefresh } from "@/components/live-refresh";
import { NotAnswered, SignInFirst } from "@/components/refused";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/jobs/[id]">): Promise<Metadata> {
  return { title: `Job ${(await params).id} · Omarchy Mac Lab` };
}

// A job's page, for whoever labd lets read the job: to anyone else it is
// not there.
export default async function JobPage({ params }: PageProps<"/jobs/[id]">) {
  const answer = await load((await params).id);
  if (answer.kind === "not-found") notFound();
  if (answer.kind === "sign-in") return <SignInFirst />;
  if (answer.kind === "error") {
    return (
      <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
        <LiveRefresh kinds={["job"]} />
        <h1 className="text-page-title">Job</h1>
        <NotAnswered sentence={answer.sentence} />
      </main>
    );
  }
  return <JobView key={answer.data.job.id} start={answer.data.start} next={answer.data.next} job={answer.data.job} acts={answer.data.acts} />;
}
