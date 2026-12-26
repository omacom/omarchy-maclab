"use client";

import Link from "@/components/link";
import { useRefresh } from "@/lib/live";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { Act } from "@/components/act";
import { CopyButton } from "@/components/docs/copy-button";
import { chipWords } from "@/components/chip-head";
import { Button } from "@/components/ui/button";
import { byChip, chipIn } from "@/lib/chips";
import { type FormAnswer, type FormRefused, refused } from "@/lib/forms";
import { useLive } from "@/lib/live";
import type { CodeAnswer, Lend, LendApproval, LendAsked, LendCode, LendConfirm, LendDone, LendNeedsRequest, Terms } from "./types";

export type LendActions = {
  requestToLend: (model: string, note: string, contact: string) => Promise<FormAnswer>;
  withdraw: (confirm: boolean) => Promise<FormAnswer>;
  checkCode: (code: string) => Promise<CodeAnswer>;
  approve: (body: LendApproval) => Promise<LendDone | FormRefused>;
  cancel: (code: string) => Promise<LendDone | FormRefused>;
};

const link = "text-link underline underline-offset-2 hover:text-link-hover";
const field = "h-8 rounded-md border border-input bg-transparent px-2 text-ui";
const failed = "The lab's web could not send that: nothing has changed.";

function Panel({ id, title, tone, children }: { id: string; title: string; tone?: "warning"; children: ReactNode }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={tone ? "grid gap-3 rounded-md border border-rule-warning bg-panel-warning p-5" : "lab-panel grid gap-3"}
    >
      <h2 id={`${id}-title`} className="text-panel font-medium tracking-heading">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Command({ line }: { line: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md border bg-panel-code p-2">
      <code className="min-w-0 flex-1 font-mono text-id wrap-anywhere whitespace-pre-wrap">{line}</code>
      <CopyButton text={line} />
    </div>
  );
}

const Refusal = ({ said }: { said?: string }) =>
  said ? (
    <p role="alert" className="text-caption text-destructive">
      {said}
    </p>
  ) : null;

function WhatTheLabMay({ children }: { children?: ReactNode }) {
  const rows = [
    [
      "Qualification",
      "every Mac starts here",
      "Restart the Mac into test kernels, the M team's own included, and back; run its own tests; collect hardware facts, logs and test output; see the screen and the live journal while a job or a Lease holds the Mac. Who: Maintainers, and M team members holding a Lease.",
    ],
    ["Full", "you choose it, on the Mac", "Also a root shell, their own scripts, staged Mesa."],
    [
      "Never",
      "",
      "A Hard reset: a hung Mac waits for its own watchdog, then for you. Anything outside the Availability window or on battery. Publishing its reports unless you turn that on.",
    ],
  ];
  return (
    <Panel id="what-the-lab-may-do" title="What the lab may and may not do">
      <div tabIndex={0} className="overflow-x-auto">
        <table className="w-full text-ui">
          <thead>
            <tr className="h-10 border-b border-rule-grid text-left text-caption text-ink-secondary">
              <th scope="col" className="pr-4 font-normal">Access level</th>
              <th scope="col" className="font-normal">The lab may</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([level, note, may]) => (
              <tr key={level} className="border-b border-rule-grid align-top">
                <th scope="row" className="py-2 pr-4 text-left font-medium">
                  {level} {note ? <span className="font-normal text-muted-foreground">({note})</span> : null}
                </th>
                <td className="py-2 text-ink-body">{may}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {children}
    </Panel>
  );
}

function TestMachines({ children }: { children?: ReactNode }) {
  return (
    <Panel id="test-machine" title="Test machines only" tone="warning">
      {children ?? (
        <p className="text-article">
          Lend only a Test machine: a Mac with nothing on it, in Omarchy or in macOS, that you cannot afford to lose or
          to have read. A Mac you use every day is not welcome. No software checks this: your confirmation covers it.
        </p>
      )}
    </Panel>
  );
}

function TermsLine({ terms }: { terms: Terms }) {
  return (
    <>
      <p className="text-article font-medium">{terms.line}</p>
      <p className="text-caption text-ink-secondary">
        Dated <time dateTime={terms.date}>{terms.date}</time>.{" "}
        <Link href="/terms" className={link}>
          The terms
        </Link>
      </p>
    </>
  );
}

// A Request to lend: the Mac's model, chosen or as `lab lend` found it, a note
// and a contact for Maintainers.
function RequestForm({
  models,
  model: fixed,
  declined,
  send,
  onSent,
}: {
  models?: { id: string; name: string }[];
  model?: { id: string; name: string };
  declined: LendAsked | null;
  send: LendActions["requestToLend"];
  onSent?: () => void;
}) {
  const refresh = useRefresh();
  const [model, setModel] = useState(fixed?.id ?? "");
  const [note, setNote] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setSaid(undefined);
    try {
      const answer = await send(model, note, contact);
      if (refused(answer)) setSaid(answer.refused);
      else if (onSent) onSent();
      else refresh();
    } catch {
      setSaid(failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid max-w-xl gap-3">
      {fixed ? (
        <p className="text-ui">
          Model: <span className="font-medium">{fixed.name}</span>
        </p>
      ) : (
        <label className="grid gap-1 text-caption text-ink-secondary">
          Model
          <select name="model" required value={model} onChange={(e) => setModel(e.target.value)} className={field}>
            <option value="">choose the Mac&apos;s model</option>
            {byChip(models ?? [], (m) => chipIn(m.name)).map(([chip, of]) => (
              <optgroup key={chip} label={chipWords(chip)}>
                {of.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      <label className="grid gap-1 text-caption text-ink-secondary">
        Note (optional)
        <input name="note" maxLength={500} autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      <label className="grid gap-1 text-caption text-ink-secondary">
        Contact (optional, Maintainers only)
        <input
          name="contact"
          maxLength={200}
          autoComplete="off"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          className={field}
        />
      </label>
      <div>
        <Button type="submit" disabled={busy}>
          {declined ? "Ask again" : "Send a Request to lend"}
        </Button>
      </div>
      <Refusal said={said} />
    </form>
  );
}

// Lend a Mac: the Test machine rule, what the lab may do, the terms, then for
// whoever looks: the install line, their count against their cap, or their
// Request to lend.
export function LendView({ data, actions }: { data: Lend; actions: LendActions }) {
  useLive();
  const install = `curl -fsSL ${data.install_url} | bash`;
  return (
    <div className="grid gap-6">
      <h1 className="text-page-title font-medium tracking-heading">Lend a Mac</h1>
      <TestMachines />
      <WhatTheLabMay>
        <p className="text-caption text-ink-secondary">
          A test kernel has full control of the machine, files included. Installing a Release and rolling back is not
          offered on a Volunteer&apos;s Mac. Joining, pausing, changing the window or the Access level, and leaving are
          posted to the Lab group on Signal, where the M team is, under the Mac&apos;s name, never yours. Nothing is sent
          to you about Leases: My Macs shows who holds one and until when. Each Mac arrives with its Availability window
          open (always) so its first check can run right away; you can change the window, pause, choose the Access
          level, read every record and leave at any time on My Macs.
        </p>
        <p className="text-caption text-ink-secondary">
          A Mac that is in another lab: <code className="font-mono text-id">lab lend</code> names that lab and asks
          once. On yes the Mac leaves it (removing it locally even if that lab is unreachable), then joins here at
          Qualification with publishing off, keeping an Availability window it already had.
        </p>
      </WhatTheLabMay>
      <Panel id="terms" title="The terms">
        <TermsLine terms={data.terms} />
        <p className="text-caption text-ink-secondary">
          You confirm these terms on{" "}
          <Link href="/lend/confirm" className={link}>
            the confirmation page
          </Link>{" "}
          when lending a Mac.
        </p>
      </Panel>
      {!data.signed_in ? (
        <Panel id="lend" title="Lend a Mac">
          <p className="text-article">
            Run this one line on Omarchy on the Apple Silicon Mac you want to lend. It installs{" "}
            <code className="font-mono text-id">lab</code>, checks the Mac, signs you in with GitHub in your browser, and
            sets the Mac up.
          </p>
          <Command line={install} />
          <p className="text-caption text-ink-secondary">
            Already have <code className="font-mono text-id">lab</code> installed? Run{" "}
            <code className="font-mono text-id">lab lend</code>. If you are outside the Omarchy M team,{" "}
            <Link href="/sign-in" className={link} rel="nofollow">
              sign in
            </Link>{" "}
            to send a Request to lend, or run the line above and ask during sign-in.
          </p>
        </Panel>
      ) : data.leave ? (
        <Panel id="lend" title="Your Macs">
          <p className="font-mono text-id text-ink-secondary">
            {data.lends}
            {data.cap ? ` of ${data.cap}` : ""}
          </p>
          <p className="text-caption text-ink-secondary">
            {data.cap ? "Each Mac you lend counts toward your cap. Macs that left do not." : "A Maintainer has no cap."}
          </p>
          {data.at_cap ? (
            <p className="text-ui">
              You lend {data.cap} Macs, which is your cap. One has to Leave first, or a Maintainer raises your cap.
            </p>
          ) : (
            <>
              <p className="text-article">
                Run this one line on Omarchy on the Apple Silicon Mac you want to lend (sitting at it or over SSH):
              </p>
              <Command line={install} />
              <p className="text-caption text-ink-secondary">
                Already have <code className="font-mono text-id">lab</code> installed on that Mac? Run{" "}
                <code className="font-mono text-id">lab lend</code>. It checks the Mac, shows a code to enter on{" "}
                <Link href="/lend/confirm" className={link}>
                  {data.address}/lend/confirm
                </Link>
                , and enrolls and signs the Mac in together.
              </p>
            </>
          )}
        </Panel>
      ) : data.waiting ? (
        <Panel id="request" title="Your Request to lend">
          <p className="text-ui">
            Waiting since {data.waiting.when}, for a {data.waiting.model}. A Maintainer answers here; nothing is sent to
            you.
          </p>
          <Act label="Withdraw" run={(c) => actions.withdraw(c)} />
        </Panel>
      ) : (
        <Panel id="request" title="Request to lend">
          <p className="text-ui">
            {data.declined
              ? `Declined ${data.declined.when}${data.declined.reason ? `: ${data.declined.reason}` : ""}. You can ask again at once.`
              : "Lending needs leave, once per person. Send a Request to lend and a Maintainer answers on this page; the lab sends you nothing."}
          </p>
          <RequestForm models={data.models ?? undefined} declined={data.declined} send={actions.requestToLend} />
        </Panel>
      )}
    </div>
  );
}

function Approve({ data, mac, actions, finished }: { data: LendConfirm; mac: LendCode; actions: LendActions; finished: (d: LendDone) => void }) {
  const [name, setName] = useState(mac.name);
  const [accepted, setAccepted] = useState(false);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  const replacing = mac.replacing_handle !== "";

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setSaid(undefined);
    const body: LendApproval = { code: mac.code, name, accept_terms: data.terms.sha256 };
    if (replacing) Object.assign(body, { replace_signin: "yes", replace_account_id: mac.replacing_account_id, replace_signed_at: mac.replacing_signed_at });
    try {
      const answer = await actions.approve(body);
      if (refused(answer)) setSaid(answer.refused);
      else finished(answer);
    } catch {
      setSaid(failed);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    setSaid(undefined);
    try {
      const answer = await actions.cancel(mac.code);
      if (refused(answer)) setSaid(answer.refused);
      else finished(answer);
    } catch {
      setSaid(failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TestMachines>
        <p className="text-article">
          Confirming lends <span className="font-medium">{mac.model_name}</span> (code{" "}
          <code className="font-mono text-id">{mac.code}</code>) as a Volunteer&apos;s Mac under{" "}
          <span className="font-medium">@{data.handle}</span>. Lend only a Test machine: a Mac with nothing on it, in
          Omarchy or in macOS, that you cannot afford to lose or to have read.
        </p>
        <p className="text-caption text-ink-secondary">
          It starts at Qualification with publishing off and its Availability window open (always) on a fresh Mac, or
          keeps your saved schedule if it moves from another lab, so its first baseline check can run in its open
          window (that first check restarts the Mac twice). You can change the Availability window, pause or leave at
          any time on My Macs.
        </p>
      </TestMachines>
      <WhatTheLabMay />
      <Panel id="confirm-lend" title="Terms and Mac name">
        <TermsLine terms={data.terms} />
        <form onSubmit={send} className="grid max-w-xl gap-3">
          <label className="grid gap-1 text-caption text-ink-secondary">
            Name
            <input
              name="name"
              required
              maxLength={31}
              pattern="[a-z0-9][a-z0-9\-]{0,30}"
              autoComplete="off"
              spellCheck={false}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`${field} font-mono`}
            />
          </label>
          <p className="text-caption text-ink-secondary">
            Lowercase letters, digits and dashes, up to 31, unique in the lab. No rename later. Shown to Maintainers, the
            M team, the Lab group on Signal and the notice service; never the public site.
          </p>
          <label className="flex items-start gap-2 text-ui">
            <input type="checkbox" name="accept_terms" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            I confirm this is a Test machine and accept these terms.
          </label>
          {replacing ? (
            <label className="flex items-start gap-2 text-ui">
              <input type="checkbox" name="replace_signin" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              <span>
                This Mac is currently signed in as <span className="font-medium">@{mac.replacing_handle}</span>. Replace
                its Mac sign-in with <span className="font-medium">@{data.handle}</span>.
              </span>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy || !accepted || !name || (replacing && !replace)}>
              Accept terms and lend this Mac
            </Button>
            <Button variant="outline" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
          </div>
          <Refusal said={said} />
        </form>
      </Panel>
    </>
  );
}

// Confirming a Mac to lend: the code `lab lend` shows, then the Mac, the terms
// and its name, or a Request to lend for a person without leave.
export function LendConfirmView({ data, actions }: { data: LendConfirm; actions: LendActions }) {
  useLive();
  const router = useRouter();
  // A Request to lend sent or withdrawn from here is answered on Lend a Mac.
  const toLend = () => router.push("/lend");
  const [code, setCode] = useState("");
  const [mac, setMac] = useState<LendCode>();
  const [request, setRequest] = useState<LendNeedsRequest>();
  const [done, setDone] = useState<LendDone>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();

  async function enter(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setSaid(undefined);
    try {
      const answer = await actions.checkCode(code);
      if ("refused" in answer) setSaid(answer.refused);
      else if ("lend" in answer) setMac(answer.lend);
      else setRequest(answer.request);
    } catch {
      setSaid(failed);
    } finally {
      setBusy(false);
    }
  }

  let body: ReactNode;
  if (done) {
    body = (
      <Panel id="lend-done" title="Done" tone="warning">
        <p className="text-article" role="status">
          {done.done}
        </p>
        {done.my_macs ? (
          <Link href="/my-macs" className={link}>
            Open My Macs
          </Link>
        ) : null}
      </Panel>
    );
  } else if (mac) {
    // New terms are accepted afresh: the form starts again when they change.
    body = <Approve key={data.terms.sha256} data={data} mac={mac} actions={actions} finished={setDone} />;
  } else if (request) {
    body = (
      <Panel id="request" title="Request to lend">
        <p className="text-ui">
          {request.waiting
            ? `Your Request to lend is waiting since ${request.waiting.when}, for a ${request.waiting.model}. A Maintainer answers on Lend a Mac; once approved, run lab lend again.`
            : request.declined
              ? `Your previous Request to lend was declined ${request.declined.when}${request.declined.reason ? `: ${request.declined.reason}` : ""}. You can ask again right away.`
              : `Lending needs leave from a Maintainer, once per person. Send a Request to lend for your Mac, and once approved run lab lend again.`}
        </p>
        {request.waiting ? (
          <Act label="Withdraw" run={(c) => actions.withdraw(c)} onDone={toLend} />
        ) : (
          <RequestForm
            model={{ id: request.model_id, name: request.model_name }}
            declined={request.declined}
            send={actions.requestToLend}
            onSent={toLend}
          />
        )}
      </Panel>
    );
  } else if (data.preview) {
    body = <p className="text-ui text-ink-secondary">The lab is in Preview: it takes no Mac to lend yet.</p>;
  } else {
    body = (
      <Panel id="code-entry" title="Enter the code from your terminal">
        <p className="text-ui">
          Type the 8-character code shown by <code className="font-mono text-id">lab lend</code> on the Mac you want to
          lend.
        </p>
        <form onSubmit={enter} className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-caption text-ink-secondary">
            Code
            <input
              name="code"
              required
              maxLength={12}
              placeholder="ABCD-2345"
              autoComplete="off"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={`${field} font-mono`}
            />
          </label>
          <Button type="submit" disabled={busy}>
            Continue
          </Button>
        </form>
        <Refusal said={said} />
      </Panel>
    );
  }

  return (
    <div className="grid gap-6">
      <h1 className="text-page-title font-medium tracking-heading">Confirm lending a Mac</h1>
      {body}
    </div>
  );
}
