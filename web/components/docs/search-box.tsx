"use client";

import { Search } from "lucide-react";
import Form from "next/form";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { Kbd } from "@/components/ui/kbd";

// The search field of the docs' top bar. It asks the docs' own search page,
// which works without script; ⌘ K or Ctrl K moves to it from anywhere. On
// the search page it holds the words searched for.
export function SearchBox({ action }: { action: string }) {
  const field = useRef<HTMLInputElement>(null);
  const params = useSearchParams();
  const query = usePathname().endsWith("/search") ? (params.get("q") ?? "") : "";

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        field.current?.focus();
        field.current?.select();
      }
      if (event.key === "Escape" && document.activeElement === field.current) field.current?.blur();
    };
    window.addEventListener("keydown", onKey);
    document.documentElement.dataset.searchReady = "";
    return () => {
      delete document.documentElement.dataset.searchReady;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <Form action={action} role="search" className="ml-auto min-w-0">
      <label className="flex h-8 w-64 max-w-full items-center gap-2 rounded-md border border-input px-3 text-ui text-ink-secondary focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus-ring">
        <Search aria-hidden="true" />
        <span className="sr-only">Search the docs</span>
        <input
          ref={field}
          key={query}
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Search"
          maxLength={200}
          className="min-w-0 flex-1 bg-transparent text-foreground placeholder:text-ink-secondary focus:outline-none"
        />
        <Kbd aria-hidden="true" className="max-sm:hidden">
          ⌘ K
        </Kbd>
      </label>
    </Form>
  );
}
