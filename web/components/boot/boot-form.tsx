"use client";

import { type ChangeEvent, type ReactNode, useState, useTransition } from "react";
import type { BootReply } from "@/app/(lab)/boot/actions";
import type { BootForm as Form } from "@/app/(lab)/boot/data";
import { type Reply, Twice, useTwice } from "@/components/ask-twice";
import { chipWords } from "@/components/chip-head";
import { Button } from "@/components/ui/button";
import { byChip, chipIn } from "@/lib/chips";
import type { BootData } from "@/lib/shapes";

const field =
  "h-8 w-full rounded-md border border-input bg-surface-inset px-3 font-mono text-data placeholder:text-muted-foreground";
const quiet = "text-caption text-muted-foreground";
const code = "font-mono text-id";

function Group({ legend, children }: { legend: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="grid gap-2 border-t border-rule-grid pt-3">
      <legend className="float-left mb-1 font-medium text-ink-primary">{legend}</legend>
      {children}
    </fieldset>
  );
}

// The boot form: a Mac this viewer may boot on now, a kernel, its tests. labd
// decides whether the job runs; what it refuses is shown above the button.
export function BootForm({
  data,
  boot,
  crash,
}: {
  data: BootData;
  boot: (form: Form, confirmed: boolean) => Promise<BootReply>;
  crash: (mac: string, confirm: boolean) => Promise<Reply>;
}) {
  const macs = data.Macs ?? [];
  const [form, setForm] = useState<Form>({
    mac: macs.find((m) => m.Chosen)?.Name ?? "",
    kernel: data.Kernel || "artifact",
    sha: data.SHA,
    source: data.Source,
    cmdline: data.Cmdline,
    tests: (data.Offered ?? []).filter((t) => t.Checked).map((t) => t.Name),
    scripts: data.Scripts,
    scriptsGUI: data.ScriptsGUI,
    timeout: data.Timeout,
  });
  const [asking, setAsking] = useState<{ form: Form; sentence: string }>();
  const [refused, setRefused] = useState("");
  const [sending, start] = useTransition();
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  // The page is read again every minute: a Mac it no longer offers is chosen
  // again, not sent.
  const mac = macs.some((m) => m.Name === form.mac) ? form.mac : "";
  const question = asking?.form === form && form.mac === mac ? asking.sentence : "";
  const text = (key: "sha" | "source" | "cmdline" | "timeout") => ({
    value: form[key],
    onChange: (e: ChangeEvent<HTMLInputElement>) => set(key, e.target.value),
    spellCheck: false,
    autoComplete: "off",
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setRefused("");
        start(async () => {
          const said = await boot({ ...form, mac }, !!question);
          setAsking(undefined);
          if (said && "confirm" in said) setAsking({ form, sentence: said.confirm });
          else if (said) setRefused(said.sentence);
        });
      }}
    >
      <Group
        legend={
          <>
            Mac <span className={quiet}>{data.Admin ? "free, or leased by you" : "those you lease"}</span>
          </>
        }
      >
        <select
          aria-label="Mac"
          required
          value={mac}
          onChange={(e) => set("mac", e.target.value)}
          className="h-8 w-full rounded-md border border-input bg-surface-inset px-2 text-ui"
        >
          {!mac && (
            <option value="" disabled>
              Choose a Mac
            </option>
          )}
          {byChip(macs, (m) => chipIn(m.About)).map(([chip, group]) => (
            <optgroup key={chip} label={chipWords(chip)}>
              {group.map((m) => (
                <option key={m.Name} value={m.Name}>
                  {m.Name} · {m.About}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p className={quiet}>
          {data.Admin
            ? "A job runs on a Mac you hold a Lease on; as Admin, also on a free Mac without one."
            : "A job runs only on a Mac you hold a Lease on."}
        </p>
      </Group>

      <Group legend="Kernel">
        <label className="flex items-center gap-2">
          <input type="radio" name="kernel" value="artifact" checked={form.kernel === "artifact"} onChange={() => set("kernel", "artifact")} />
          An uploaded artifact, by its sha256
        </label>
        <input aria-label="sha256 of an uploaded artifact" placeholder="sha256 of an uploaded artifact" className={field} {...text("sha")} />
        <p className={quiet}>
          A kernel tarball from <code className={code}>lab pack</code>, or a linux-*.pkg.tar.zst as it is.{" "}
          <code className={code}>lab upload FILE{!data.Maintainer && " --for MAC"}</code> uploads it and prints its sha256.
        </p>
        <label className="flex items-center gap-2">
          <input type="radio" name="kernel" value="current" checked={form.kernel === "current"} onChange={() => set("kernel", "current")} />
          The current kernel
        </label>
        <p className={quiet}>Restarts once into a lab entry on the Known-good kernel: for trying kernel arguments.</p>
        {data.MaySource ? (
          <>
            <label className="flex items-center gap-2">
              <input type="radio" name="kernel" value="source" checked={form.kernel === "source"} onChange={() => set("kernel", "source")} />
              Build from GitHub
            </label>
            <input
              aria-label="GitHub address"
              placeholder="https://github.com/owner/repo/tree/branch · /commit/sha · /pull/N"
              className={field}
              {...text("source")}
            />
            <p className={quiet}>Built on the lab&apos;s Builder with this Mac&apos;s own config, then booted. An identical build is reused.</p>
          </>
        ) : (
          <p className={quiet}>Build from GitHub: {data.BuildsClosed}.</p>
        )}
      </Group>

      <Group legend="Extra kernel arguments">
        <input aria-label="Extra kernel arguments" placeholder="nvme_apple.flush_interval=0" className={field} {...text("cmdline")} />
        <p className={quiet}>Added to the Known-good kernel&apos;s arguments.</p>
      </Group>

      <Group legend="Tests">
        <label className="flex flex-wrap items-center gap-x-2">
          <input type="checkbox" checked disabled /> boot-health{" "}
          <span className={quiet}>always: systemd state, failed units, kernel errors, boot time</span>
        </label>
        {(data.Offered ?? []).map((t) => (
          <label key={t.Name} className="flex flex-wrap items-center gap-x-2">
            <input
              type="checkbox"
              checked={form.tests.includes(t.Name)}
              onChange={(e) => set("tests", e.target.checked ? [...form.tests, t.Name] : form.tests.filter((n) => n !== t.Name))}
            />
            {t.Name} <span className={quiet}>{t.About}</span>
          </label>
        ))}
      </Group>

      <Group legend="Your own scripts">
        <textarea
          aria-label="Your own scripts"
          rows={3}
          placeholder="name sha256"
          spellCheck={false}
          value={form.scripts}
          onChange={(e) => set("scripts", e.target.value)}
          className="w-full rounded-md border border-input bg-surface-inset px-3 py-2 font-mono text-data placeholder:text-muted-foreground"
        />
        <p className={quiet}>
          One line each: a name, then the sha256 <code className={code}>lab upload</code> printed for the script. A script writes
          what it keeps to <code className={code}>$MACLAB_OUT</code>. On a Volunteer&apos;s Mac only at Access level Full.
        </p>
        <label className="flex flex-wrap items-center gap-x-2">
          <input type="checkbox" checked={form.scriptsGUI} onChange={(e) => set("scriptsGUI", e.target.checked)} /> Run them in the GUI
          session <span className={quiet}>as the Mac&apos;s GUI user, inside Hyprland</span>
        </label>
      </Group>

      <Group legend="Boot timeout">
        <p className="flex items-center gap-2">
          <input aria-label="Boot timeout in seconds" inputMode="numeric" size={5} className="h-8 w-24 rounded-md border border-input bg-surface-inset px-3 font-mono text-data" {...text("timeout")} /> s
        </p>
      </Group>

      {refused && (
        <p role="alert" className="text-destructive">
          {refused}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <Button type="submit" disabled={sending}>
          {question || "Boot it"}
        </Button>
        {question && <Button type="button" variant="outline" onClick={() => setAsking(undefined)}>Leave it as it is</Button>}
        {/* A Crash test asked for one Mac is dropped when another is chosen, or
            the page read again offers it no more: the question is that Mac's. */}
        {!question && data.MayCrash && <Crash key={mac} mac={mac} sentence={data.CrashSentence} crash={crash} busy={sending} />}
      </div>
    </form>
  );
}

function Crash({
  mac,
  sentence,
  crash,
  busy,
}: {
  mac: string;
  sentence: string;
  crash: (mac: string, confirm: boolean) => Promise<Reply>;
  busy: boolean;
}) {
  const crashing = useTwice();
  return (
    <Twice twice={crashing}>
      <Button
        type="button"
        variant="destructive"
        disabled={busy || crashing.step.at === "sending"}
        onClick={() => void crashing.ask((confirm) => crash(mac, confirm), mac ? sentence.replace(/^Crash test:/, `Crash test on ${mac}:`) : sentence)}
      >
        Crash test
      </Button>
    </Twice>
  );
}
