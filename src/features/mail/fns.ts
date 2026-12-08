// Club mail server functions (docs/superpowers/specs/2026-12-08-mailflare-design.md §4); each one's domain code starts
// with requireAdmin, and each one refuses with a 404 while the Mailflare settings are off.
import { createServerFn } from "@tanstack/react-start";
import type { MailFilter } from "./mail.server";

const pass = <T,>(input: unknown) => input as T;

export const mailOverviewFn = createServerFn()
  .validator(pass<MailFilter>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.mailOverview(c, data));
  });

/** A POST: opening a message marks it read in Mailflare. */
export const openMailFn = createServerFn({ method: "POST" })
  .validator(pass<MailFilter & { id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.openMail(c, data));
  });

export const replyMailFn = createServerFn({ method: "POST" })
  .validator(pass<MailFilter & { id: string; text: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.replyMail(c, data));
  });

export const replyToInboxFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; text: string; mailbox?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.replyToInbox(c, data));
  });
