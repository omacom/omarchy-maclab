import Form from "@/components/form";
import { Button } from "@/components/ui/button";
import { chipWords } from "@/components/chip-head";
import { byChip, chipIn } from "@/lib/chips";
import { exportHref, webHref } from "@/lib/results/href";
import type { FilterBarView } from "@/lib/results/types";
import { LabLink } from "./bits";

// The filter bar, as labd describes it: a form of the filters the view
// takes, sent in the address, then how many runs match, each picked filter
// as a link that removes it, and the exports with the same filters, served
// by labd.
// keep is what the web adds to labd's form of its own: the matrix's look,
// which labd does not know, so that filtering keeps it.
export function FilterBar({ bar, keep = {} }: { bar: FilterBarView; keep?: Record<string, string> }) {
  const kept = (href: string) => {
    const extra = new URLSearchParams(keep).toString();
    return extra ? `${href}${href.includes("?") ? "&" : "?"}${extra}` : href;
  };
  const control =
    "h-8 rounded-md border border-input bg-surface-inset px-2 text-ui text-foreground hover:border-rule-essential";
  return (
    <div className="grid gap-3">
      {bar.Selects?.length || bar.Dates?.length || bar.HasCheck ? (
        <Form action={webHref(bar.Action)} role="search" aria-label="Filter the runs" className="flex flex-wrap items-end gap-3">
          {(bar.Hidden ?? []).map((field) => (
            <input key={field.Name} type="hidden" name={field.Name} value={field.Value} />
          ))}
          {Object.entries(keep).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {(bar.Selects ?? []).map((select) => (
            <label key={select.Key} className="grid gap-1 text-caption text-ink-secondary">
              {select.Label}
              <select
                name={select.Key}
                defaultValue={(select.Options ?? []).find((o) => o.Selected)?.Value ?? ""}
                className={control}
              >
                <option value="">any</option>
                {select.Key === "model"
                  ? byChip(select.Options ?? [], (option) => chipIn(option.Words)).map(([chip, options]) => (
                      <optgroup key={chip} label={chipWords(chip)}>
                        <Options options={options} />
                      </optgroup>
                    ))
                  : <Options options={select.Options ?? []} />}
              </select>
            </label>
          ))}
          {(bar.Dates ?? []).map((date) => (
            <label key={date.Name} className="grid gap-1 text-caption text-ink-secondary">
              uploaded {date.Name}
              <input type="date" name={date.Name} defaultValue={date.Value} className={control} />
            </label>
          ))}
          {bar.HasCheck ? (
            <label className="flex h-8 items-center gap-2 text-caption text-ink-secondary">
              <input type="checkbox" name="confirmed" value="1" defaultChecked={bar.Confirmed} className="accent-brand" />
              confirmed only
            </label>
          ) : null}
          <Button type="submit" variant="outline">
            Filter
          </Button>
        </Form>
      ) : null}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption" aria-live="polite">
        <span>
          <strong className="font-medium text-foreground">{bar.CountWords}</strong> {bar.Verb}
        </span>
        {(bar.Chips ?? []).map((chip) => (
          <LabLink
            key={chip.Key}
            href={kept(chip.Href)}
            aria-label={`Remove the filter ${chip.Words}`}
            className="rounded-sm border border-rule-control px-1.5 text-ink-body"
          >
            {chip.Words} <span aria-hidden="true">×</span>
          </LabLink>
        ))}
        {bar.Clear ? <LabLink href={kept(bar.Clear)}>clear</LabLink> : null}
        {bar.Exports?.length ? <Exports links={bar.Exports} /> : null}
      </p>
    </div>
  );
}

function Options({ options }: { options: { Value: string; Words: string }[] }) {
  return options.map((option) => (
    <option key={option.Value} value={option.Value}>
      {option.Words}
    </option>
  ));
}

// Downloads, each an address of labd's: a plain link, never one the web
// routes, so that it serves from labd under any build of the web.
export function Exports({ links }: { links: { Name: string; Href: string }[] }) {
  return (
    <span className="text-muted-foreground">
      download{" "}
      {links.map((link) => {
        const href = exportHref(link.Href);
        return href ? (
          <a key={link.Name} href={href} className="mr-2 font-mono text-id text-link underline underline-offset-2 hover:text-link-hover">
            {link.Name}
          </a>
        ) : null;
      })}
    </span>
  );
}
