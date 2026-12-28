import type { ReactNode } from "react";
import { signInOn } from "@/lib/auth/settings";
import { currentViewer } from "@/lib/labd/viewer";
import { shellData } from "@/lib/shell/data";
import { Shell } from "./shell/bar";

export async function LabHeader({ children, missing }: { children: ReactNode; missing?: boolean }) {
  // A local miss (including the bare relay) needs no trip to labd.
  if (missing && !(await currentViewer()).signedIn)
    return (
      <Shell data={{ sections: [] }} signIn={signInOn()}>
        {children}
      </Shell>
    );
  const data = await shellData();
  return (
    <Shell data={data} signIn={signInOn()}>
      {children}
    </Shell>
  );
}
