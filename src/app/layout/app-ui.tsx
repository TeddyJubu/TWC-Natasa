// The signed-in pages' building blocks under the names their pages import. The pieces themselves are the component
// library's (`@/ui`, docs/agents/components.md): a page that is touched takes them from there.
import * as React from "react";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { cn } from "@/index";
import { Section } from "@/ui";
import { ring } from "./app-classes";

export {
  Chip, DateBlock as TicketDate, EditButton, Empty as EmptySlot, FactCell, LoadError as InlineError, Row, Section as Letter, Stamp, type ChipTone,
} from "@/ui";

/** A section whose children (or a list's items) are rows on hairlines: the admin cards. */
export const Card = (section: Omit<React.ComponentProps<typeof Section>, "rule" | "rows">) => <Section {...section} rows />;

/** A labelled switch row: a ui-sdk Switch, named by the whole label. */
export function Toggle({ label, description, ...control }: { label: string; description: string } & Omit<React.ComponentProps<typeof Switch>, "children" | "className">) {
  return (
    <label className="flex cursor-pointer items-start gap-6 px-4 py-4.5 sm:px-5.5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-base font-medium text-ink">{label}</span>
        <span className="text-[13px]/[1.5] text-app-muted">{description}</span>
      </span>
      <Switch {...control} className="relative mt-0.5 h-6.5 w-11 shrink-0 cursor-[inherit] rounded-full bg-ink/30 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-app-accent data-checked:bg-ink motion-reduce:transition-none">
        <SwitchThumb className="absolute top-0.75 left-0.75 size-5 rounded-full bg-app transition-transform duration-300 ease-snap data-checked:translate-x-4.5 motion-reduce:transition-none" />
      </Switch>
    </label>
  );
}

/**
 * A person's address on the admin, always a link that opens a message to her, so an admin can answer from where she
 * read it. Encoded, since an address she typed may hold a `?`, which would add fields to the message; half a character
 * (a lone surrogate, which a public form can be sent) is left out of it, since encoding one throws and takes the page down.
 */
export function MailTo({ email }: { email: string }) {
  return <a className={cn("underline", ring)} href={`mailto:${encodeURIComponent(email.replace(/\p{Surrogate}/gu, "")).replace("%40", "@")}`}>{email}</a>;
}
