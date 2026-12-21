import { headers } from "next/headers";
import { fixturesOn, type Loaded } from "@/lib/fixtures";
import { forPage, forWrite } from "@/lib/labd/answer";
import { hasLabd } from "@/lib/labd/ahead";
import { callLabd } from "@/lib/labd/client";
import type { Route, Routes } from "@/lib/labd/contract";
import { currentViewer } from "@/lib/labd/viewer";
import type { FormRefused } from "@/lib/forms";

export const connected = () => !fixturesOn() && hasLabd();

type Takes<R extends Route> = Parameters<typeof callLabd<R>>[2];

export async function read<R extends Extract<Route, `GET ${string}`>>(
  back: string,
  route: R,
  takes: Takes<R>,
): Promise<Loaded<Routes[R]["answer"]>> {
  const viewer = await currentViewer();
  const shown = await forPage(await callLabd(viewer, route, takes, await headers()), viewer, back);
  return "sentence" in shown ? { failed: shown.sentence } : shown;
}

export async function post<R extends Extract<Route, `POST ${string}`>>(
  back: string,
  route: R,
  takes: Takes<R>,
): Promise<Routes[R]["answer"] | FormRefused> {
  const viewer = await currentViewer();
  const answer = await forWrite(await callLabd(viewer, route, takes, await headers()), viewer, back);
  return answer.ok ? answer.data : { refused: answer.sentence };
}
