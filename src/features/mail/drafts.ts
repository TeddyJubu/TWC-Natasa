// Compose's and Forward's unsent words, kept by the panel per message being written, as replies are kept per conversation.

/** A message of a conversation, as Forward names it; `sendsAs`: the club address a forward of it goes out from. */
export type Source = { id: string; from: string; at: string; sendsAs?: string };
/** `earlier`: a Forward kept for a message that is no longer the conversation's newest. */
export type ComposeWhat = { kind: "compose" } | ({ kind: "forward"; subject: string; earlier?: boolean } & Source);
/** What was typed into Compose or Forward, kept by the panel when she closes it without sending; `from`: Compose's
 *  chosen club address ("" for the default). */
export type ComposeDraft = { from: string; to: string; cc: string; subject: string; text: string };
export const EMPTY_DRAFT: ComposeDraft = { from: "", to: "", cc: "", subject: "", text: "" };
/** One Compose draft, and one Forward draft per message forwarded. */
export const draftKey = (what: { kind: "compose" } | { kind: "forward"; id: string }) => (what.kind === "forward" ? `forward:${what.id}` : "compose");
/** Whether anything was typed: a From chosen alone is no words to keep. */
export const hasWords = (d: ComposeDraft | undefined) => !!d && [d.to, d.cc, d.subject, d.text].some((v) => v.trim() !== "");
