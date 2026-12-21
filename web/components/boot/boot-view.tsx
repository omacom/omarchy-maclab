import Link from "@/components/link";
import type { BootReply } from "@/app/(lab)/boot/actions";
import type { BootForm as Form } from "@/app/(lab)/boot/data";
import type { Reply } from "@/components/ask-twice";
import { Copy } from "@/components/copy";
import { LabPage } from "@/components/lab-page";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import type { BootData } from "@/lib/shapes";
import { BootForm } from "./boot-form";

const quiet = "text-caption text-muted-foreground";

// Boot a kernel, for the M team and up: stage, boot once, test, restore.
export function BootView({
  data,
  boot,
  crash,
}: {
  data: BootData;
  boot: (form: Form, confirmed: boolean) => Promise<BootReply>;
  crash: (mac: string, confirm: boolean) => Promise<Reply>;
}) {
  return (
    <LabPage
      crumbs={[{ label: "Jobs", href: "/jobs" }]}
      title="Boot a kernel"
      subtitle="Stage, boot once, test, restore. The job appears under Jobs."
    >
      {data.Flash && (
        <p role="alert" className="text-destructive">
          {data.Flash}
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Boot a kernel</CardTitle>
          </CardHeader>
          <div className="mt-4 grid gap-3">
            {data.NotOffered && <p className="text-warning">{data.NotOffered}</p>}
            {data.Macs?.length ? (
              <BootForm data={data} boot={boot} crash={crash} />
            ) : (
              <>
                {data.Admin ? (
                  <p>
                    <b>No Mac takes a job now.</b> Each is leased, outside its Availability window or has not passed its baseline.
                  </p>
                ) : (
                  <p>
                    <b>You hold no Lease.</b> Lease a Mac first: a job runs only on a Mac you hold.
                  </p>
                )}
                <p>
                  <Link href="/fleet" className="text-link underline underline-offset-2 hover:text-link-hover">
                    Macs
                  </Link>
                </p>
              </>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Artifacts and agents</CardTitle>
          </CardHeader>
          <div className="mt-4 grid gap-3">
            <p className={quiet}>
              A kernel artifact is a tarball with one <code className="font-mono text-id">usr/lib/modules/&lt;release&gt;/</code>. The
              same from a terminal or an agent:
            </p>
            <Copy text="lab pack --build ~/aurora-build/…/build/base" what="the lab pack command" />
            <Copy text={`lab run ${data.GuideMac} --kernel kernel-7.2.0-lab1.tar.zst --gui-test gui-smoke`} what="the lab run command" />
            <Copy text="lab mcp" what="lab mcp" />
            <p className={quiet}>
              <code className="font-mono text-id">lab run</code> uploads the file and waits for the job.{" "}
              <code className="font-mono text-id">lab mcp</code> gives an agent the same commands as tools.
            </p>
          </div>
        </Card>
      </div>
    </LabPage>
  );
}
