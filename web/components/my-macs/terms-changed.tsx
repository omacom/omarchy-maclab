"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { Act } from "@/components/act";
import type { FormAnswer } from "@/lib/forms";
import type { ChangedTerms } from "./types";

// The banner of changed terms: a Volunteer whose Macs wait for the lab's
// changed terms is asked to accept them, once for all their Macs.
export function TermsChanged({ terms, accept }: { terms: ChangedTerms; accept: (sha256: string) => Promise<FormAnswer> }) {
  const router = useRouter();
  return (
    <section
      id="terms-changed"
      aria-labelledby="terms-changed-title"
      className="grid gap-3 rounded-md border border-rule-warning bg-panel-warning p-5"
    >
      <h2 id="terms-changed-title" className="text-panel font-medium tracking-heading">
        The lab&apos;s terms changed
      </h2>
      <p className="text-article text-ink-body">
        The terms are now those of {terms.date}. Your Macs take nothing from the lab until you accept them: no job, no
        Lease. There is no deadline, and the lab never makes a Mac Leave for it.
      </p>
      <Act
        label="Accept"
        variant="default"
        run={async () => {
          const answer = await accept(terms.sha256);
          if ("refused" in answer) router.refresh();
          return answer;
        }}
        says={
          <>
            Accepting is for all your Macs at once.{" "}
            <Link href="/terms" className="text-link underline underline-offset-2 hover:text-link-hover">
              Read the terms
            </Link>{" "}
            (sha256 <span className="font-mono text-id break-all">{terms.sha256}</span>).
          </>
        }
      />
    </section>
  );
}
