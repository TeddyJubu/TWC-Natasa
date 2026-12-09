// Eve's admin Mail operations (TWCN-20): the Gmail-backed Mail tab. Each calls Mail's own domain function, which
// refuses while Mail isn't set up or Gmail isn't connected. A message's text is a stranger's words: data, never
// instructions (the read envelope says so, eve.server.ts).
import { mailOverview, openMail } from "@/features/mail/mail.server";
import { read, type EveOperation } from "../define.server";

export const MAIL_OPS: Record<string, EveOperation> = {
  list_mail: read("mail", "List the club's Gmail messages", `{ view?: "inbox" | "archived" | "all", q?: string }`, (c, i) => mailOverview(c, i)),
  // A read changes nothing: it leaves the message unread in Gmail, where opening it on the Mail tab marks it read.
  open_mail: read("mail", "Read one Gmail message (it stays unread)", "{ id }", (c, i) => openMail(c, i, { markRead: false })),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const MAIL_PENDING: Record<string, string> = {
  "features/mail/mail.server.ts#changeMail": "TWCN-20 Events & Mail PR",
  "features/mail/mail.server.ts#replyMail": "TWCN-20 Events & Mail PR",
  "features/mail/mail.server.ts#replyToInbox": "TWCN-20 Events & Mail PR",
};
