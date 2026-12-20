import type { RunView } from "@/lib/results/types";
import { BuildSummary, LabLink, MacHandleView, Quiet, ResultCounts, RunBadge, Scroll, table, td, th } from "./bits";

// Reports as a list, newest first: as labd's pages list a model's runs.
export function RunList({ runs, label }: { runs: RunView[]; label: string }) {
  return (
    <Scroll label={label}>
      <table className={table}>
        <thead>
          <tr>
            <th className={th}>Uploaded</th>
            <th className={th}>Mac</th>
            <th className={th}>Stack / version</th>
            <th className={th}>Build</th>
            <th className={th}>Kernel</th>
            <th className={th}>Results</th>
            <th className={th}>Run</th>
            <th className={th}>Mac handle</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.PublicID} id={`report-${run.PublicID}`}>
              <td className={`${td} font-mono text-data whitespace-nowrap`}>{run.Uploaded}</td>
              <td className={td}>
                <LabLink href={run.Href}>{run.Model}</LabLink>
              </td>
              <td className={td}>{run.Label}</td>
              <td className={td}>
                <BuildSummary build={run.Build} />
              </td>
              <td className={td}>
                <Quiet className="font-mono text-id">{run.Kernel}</Quiet>
              </td>
              <td className={td}>
                <ResultCounts counts={run.Counts} />
              </td>
              <td className={td}>
                <RunBadge verified={run.Verified} />
              </td>
              <td className={td}>
                <MacHandleView mac={run.Mac} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}
