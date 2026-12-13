// Admin Mail server functions (docs/superpowers/specs/2026-12-08-gmail-admin-mail-design.md); each one's domain code
// starts with requireAdmin, and each one is a 404 while the Gmail settings are off.
import { createServerFn } from "@tanstack/react-start";
import type { MailAction, MailFilter } from "./mail.server";

const pass = <T,>(input: unknown) => input as T;

export const mailOverviewFn = createServerFn()
  .validator(pass<MailFilter>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.mailOverview(c, data));
  });

/** A POST: opening a message marks it read in Gmail. */
export const openMailFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.openMail(c, data));
  });

export const changeMailFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; action: MailAction; thread?: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.changeMail(c, data));
  });

export const replyMailFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; text: string; all?: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.replyMail(c, data));
  });

export const replyToInboxFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; text: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.replyToInbox(c, data));
  });

export const connectGmailFn = createServerFn({ method: "POST" })
  .handler(async () => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.connectGmail(c));
  });

export const disconnectGmailFn = createServerFn({ method: "POST" })
  .handler(async () => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.disconnectGmail(c));
  });

/** A POST: opening a conversation marks its unread club messages read in Gmail. */
export const openThreadFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.openThread(c, data));
  });

export const composeMailFn = createServerFn({ method: "POST" })
  .validator(pass<{ from?: string; to: string; cc?: string; subject: string; text: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.composeMail(c, data));
  });

export const forwardMailFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; to: string; cc?: string; text: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./mail.server")]);
    return serve((c) => m.forwardMail(c, data));
  });
