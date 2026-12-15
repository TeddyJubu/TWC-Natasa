// The component library's workbench (/components, dev only): one file per component in src/showcase/library/, found by
// its name, each drawn on the ground it is used on with its states side by side. `/components?c=<id>` shows one alone,
// which is what scripts/component-lab.mjs opens in a Browserbase browser.
import * as React from "react";
import { cn } from "@/index";

export type Group = "Actions" | "Forms" | "Overlays" | "Display" | "Navigation" | "Public sections" | "Members" | "Events" | "Admin" | "Eve";
export type Entry = {
  /** Its address: `/components?c=<id>`. */
  id: string; name: string; group: Group;
  /** Where it lives, from the repository root: the file to change. */
  source: string;
  /** When to use it, in a sentence. */
  use: string;
  render: () => React.ReactNode;
};

/** A row of states on the ground they are used on: `public` pages, the signed-in `app`, or `ink` and `cobalt` fields. */
export function Stage({ title, on = "public", className, children }: { title: string; on?: "public" | "app" | "ink" | "cobalt"; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm text-ink-muted">{title}</h3>
      <div data-stage={title} className={cn("min-w-0 p-5 sm:p-8", on === "app" ? "app-ground air" : "twc-page", on === "ink" && "bg-sb-ink", on === "cobalt" && "bg-sb-cobalt",
        // State names in paper on the dark fields: inherited ink at 60% is grey on cobalt and lost on ink.
        (on === "ink" || on === "cobalt") && "[&_.lib-caption]:text-sb-paper [&_.lib-caption]:opacity-85", "flex flex-wrap items-start gap-x-8 gap-y-6", className)}>{children}</div>
    </section>
  );
}

/** One state with its name under it. */
export function State({ name, className, children }: { name: string; className?: string; children: React.ReactNode }) {
  return (
    <div data-state-name={name} className={cn("flex min-w-0 flex-col items-start gap-2", className)}>
      {children}
      <span className="lib-caption font-plex text-[11px] opacity-60">{name}</span>
    </div>
  );
}
