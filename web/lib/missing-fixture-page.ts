import { load as boot } from "@/app/(lab)/boot/data";
import { load as build } from "@/app/(lab)/builds/[id]/data";
import { load as builds } from "@/app/(lab)/builds/data";
import { load as set } from "@/app/(lab)/builds/sets/[name]/data";
import { load as candidate } from "@/app/(lab)/candidates/[set]/data";
import { jobOf, jobsOf } from "@/app/(lab)/jobs/fixtures";
import { load as people } from "@/app/(lab)/people/data";
import { configOf, pageOf } from "@/app/(lab)/performance/fixtures";
import { load as releases } from "@/app/(lab)/releases/data";
import { load as compare } from "@/app/(lab)/results/compares/[id]/data";
import { load as compares } from "@/app/(lab)/results/compares/data";
import { load as feature } from "@/app/(lab)/results/features/[id]/data";
import { load as model } from "@/app/(lab)/models/[board]/data";
import { load as report } from "@/app/(lab)/results/reports/[id]/data";
import { load as aurora } from "@/app/(lab)/results/aurora/data";
import { load as data } from "@/app/(lab)/results/data/data";
import { load as features } from "@/app/(lab)/results/features/data";
import { load as gaps } from "@/app/(lab)/results/gaps/data";
import { load as models } from "@/app/(lab)/models/data";
import { load as reports } from "@/app/(lab)/results/reports/data";
import { load as matrix } from "@/app/(lab)/results/data";
import { answerOf } from "./answer";
import { type Called, fixtureState } from "./fixture-labd";
import { fixtureNamed, readFixture } from "./fixtures";
import { macPageOf, macsOf, myMacsOf, played } from "./fleet/played";
import { readAsk } from "./performance/ask";

const missing = (status: number) => answerOf(status, () => null).kind === "not-found";
const refused = (answer: Called<unknown>) => !answer.ok && missing(answer.status);

// Only for fixture previews. Check the viewer's answer before a loading
// boundary can send a 200. Leave simulated delays and errors to the page.
export async function missingFixturePage(path: string, query: URLSearchParams): Promise<boolean> {
  let segments: string[];
  try {
    segments = path.split("/").map(decodeURIComponent);
  } catch {
    return true;
  }
  const [, area, part, detail] = segments;
  const name = (first: string) => fixtureNamed(query.get("fixture") ?? undefined, first);
  const state = fixtureState();
  const quick = { state: state === "slow" ? "" : state } as const;
  switch (area) {
    case "terms": return !(await readFixture("terms", "terms"));
    case "status": return !(await readFixture("status", "parts"));
    case "sign-in": return part === "mac" && !!detail && !(await readFixture("sign-in", detail));
    case "me":
    case "my-macs": return !(await readFixture(area, name("volunteer")));
    case "lend": return !(await readFixture(area, name(part === "confirm" ? "confirm" : "leave")));
    case "boot": return refused(await boot(quick));
    case "people": return refused(await people(quick));
    case "releases": return refused(await releases(quick));
    case "candidates": return !!part && refused(await candidate({ ...quick, set: part }));
    case "builds":
      if (part === "sets" && detail) return refused(await set({ ...quick, name: detail }));
      if (part && part !== "sets") return refused(await build({ ...quick, id: part }));
      return refused(await builds(quick));
    case "models": {
      const search = { as: query.getAll("as"), fixture: query.getAll("fixture") };
      if (search.fixture[0] === "error") return false;
      return !(part ? await model(part, search) : await models(search));
    }
    case "results": {
      const search = { as: query.getAll("as"), fixture: query.getAll("fixture") };
      if (search.fixture[0] === "error") return false;
      if (!detail) {
        switch (part) {
          case undefined: return !(await matrix(search));
          case "aurora": return !(await aurora(search));
          case "compares": return !(await compares(search));
          case "data": return !(await data(search));
          case "features": return !(await features(search));
          case "gaps": return !(await gaps(search));
          case "reports": return !(await reports(search));
          default: return false;
        }
      }
      switch (part) {
        case "compares": return !(await compare(detail, search));
        case "features": return !(await feature(detail, search));
        case "reports": return !(await report(detail, search));
      }
      return false;
    }
  }

  if (process.env.LAB_WEB_FIXTURE_STATE === "error") return false;
  switch (area) {
    case "jobs": return missing((part ? await jobOf(part) : await jobsOf()).status);
    case "performance": {
      const ask = readAsk(Object.fromEntries(query));
      if (!part) return !(await pageOf(ask, state === "empty"));
      return !!detail && !(await configOf(part, detail, ask));
    }
    case "fleet":
    case "macs": {
      const viewer = await played();
      if (!viewer) return true;
      if (part) return missing((await macPageOf(viewer, part)).status);
      const { status } = await macsOf(viewer);
      return status !== 200 && status !== 401 && missing((await myMacsOf(viewer)).status);
    }
    default: return false;
  }
}
