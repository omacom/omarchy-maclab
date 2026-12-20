"use client";

import { useState } from "react";
import { Twice, useTwice } from "@/components/ask-twice";
import { Button } from "@/components/ui/button";
import type { PeopleSend } from "./people-view";

// The field under the table: a GitHub handle, signed in or not, marked as
// M team or given an Invite. Each asks once more, naming the handle.
export function MarkHandle({ send }: { send: PeopleSend }) {
  const twice = useTwice();
  const [handle, setHandle] = useState("");
  const mark = (as: "m-team" | "invite") => {
    const h = handle.trim().replace(/^@/, "");
    if (!h) return;
    void twice.ask(
      (confirm) => send({ kind: "mark", as }, confirm, h),
      as === "m-team" ? `Mark @${h} as M team` : `Give @${h} an Invite: leave to lend from their first sign-in`,
    );
  };
  return (
    <div className="mt-4">
      <Twice twice={twice}>
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => e.preventDefault()}>
          <label htmlFor="mark-handle" className="text-caption text-ink-secondary">
            A GitHub handle, signed in or not
          </label>
          <input
            id="mark-handle"
            required
            maxLength={40}
            placeholder="handle"
            autoComplete="off"
            spellCheck={false}
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            className="h-8 w-48 rounded-md border border-input bg-surface-inset px-3 text-ui placeholder:text-muted-foreground"
          />
          <Button variant="outline" onClick={() => mark("m-team")}>
            Mark as M team
          </Button>
          <Button variant="ghost" onClick={() => mark("invite")}>
            Give an Invite
          </Button>
        </form>
      </Twice>
    </div>
  );
}
