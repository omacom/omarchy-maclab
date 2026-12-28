"use client";
import { atMac, finishJob } from "@/app/(lab)/fleet/actions";
import { Ask } from "./ask";

export function Attendance({
  hands,
  publish,
  report,
  mac,
  until,
}: {
  hands?: string;
  publish?: string;
  report?: string;
  mac?: string;
  until?: string;
}) {
  if (!hands && !publish && !report && !until) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {hands ? (
        <Ask
          label="Done"
          name={`Done with Compare ${hands}`}
          sentence={`Finished the hands-on step of Compare ${hands}?`}
          go="Done"
          act={() => finishJob(hands, "done")}
        />
      ) : null}
      {publish ? (
        <Ask
          label="Publish"
          name={`Publish Compare ${publish}`}
          sentence={`Publish Compare ${publish}?`}
          go="Publish Compare"
          act={() => finishJob(publish, "publish")}
        />
      ) : null}
      {report ? (
        <Ask
          label="Publish"
          name={`Publish report for job ${report}`}
          sentence={`Publish the report from job ${report}?`}
          go="Publish report"
          act={() => finishJob(report, "report")}
        />
      ) : null}
      {mac && until ? (
        <Ask
          label="I am at the Mac"
          name={`I am at the Mac · ${mac}`}
          says={`The macOS run waits until ${until}.`}
          sentence={`Boot ${mac} into macOS once? Enter its password at the Mac.`}
          go="Boot macOS"
          act={() => atMac(mac)}
        />
      ) : null}
    </div>
  );
}
