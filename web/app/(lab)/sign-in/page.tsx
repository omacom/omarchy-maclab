import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { SignInForm } from "@/components/sign-in/sign-in-form";
import { refusedCode } from "@/lib/auth/github";
import { returnPath } from "@/lib/auth/handler";
import { readRefusal } from "@/lib/auth/refusals";
import { signInOn } from "@/lib/auth/settings";
import { currentViewer } from "@/lib/labd/viewer";

export const metadata: Metadata = { title: "Sign in · Omarchy Mac Lab" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// Sign in with GitHub, then back to the page the person came from: a path of
// the Lab address, and nothing else. A process with sign-in off has no such
// page.
export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  if (!signInOn()) notFound();
  const asked = await searchParams;
  const back = returnPath(one(asked.return)) ?? "/";
  if ((await currentViewer()).signedIn) redirect(back);
  const error = one(asked.error);
  const said =
    error === refusedCode
      ? (readRefusal(one(asked.error_description)) ?? "The lab refused the sign-in: try again.")
      : error
        ? "Sign-in did not finish: try again."
        : undefined;
  return <SignInForm back={back} said={said} />;
}
