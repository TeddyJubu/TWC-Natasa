// The signed-in pages' building blocks under the names their pages import. The pieces themselves are the component
// library's (`@/ui`, docs/agents/components.md): a page that is touched takes them from there.
import * as React from "react";
import { cn } from "@/index";
import { Section } from "@/ui";
import { ring } from "./app-classes";

export {
  Chip, DateBlock as TicketDate, EditButton, Empty as EmptySlot, FactCell, LoadError as InlineError, Row, Section as Letter, Stamp, type ChipTone,
} from "@/ui";

/** A section whose children (or a list's items) are rows on hairlines: the admin cards. */
export const Card = (section: Omit<React.ComponentProps<typeof Section>, "rule" | "rows">) => <Section {...section} rows />;

/** Moved to the component library (src/ui/toggle.tsx); the pages that still import it from here move with their area. */
export { Toggle } from "@/ui/toggle";

/**
 * A person's address on the admin, always a link that opens a message to her, so an admin can answer from where she
 * read it. Encoded, since an address she typed may hold a `?`, which would add fields to the message; half a character
 * (a lone surrogate, which a public form can be sent) is left out of it, since encoding one throws and takes the page down.
 */
export function MailTo({ email }: { email: string }) {
  return <a className={cn("underline", ring)} href={`mailto:${encodeURIComponent(email.replace(/\p{Surrogate}/gu, "")).replace("%40", "@")}`}>{email}</a>;
}
