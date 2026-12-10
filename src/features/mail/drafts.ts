// Compose's and Forward's unsent words, kept by the panel per message being written, as replies are kept per conversation.

export type ComposeWhat = { kind: "compose" } | { kind: "forward"; id: string; subject: string };
/** What was typed into Compose or Forward, kept by the panel when she closes it without sending. */
export type ComposeDraft = { to: string; cc: string; subject: string; text: string };
export const EMPTY_DRAFT: ComposeDraft = { to: "", cc: "", subject: "", text: "" };
/** One Compose draft, and one Forward draft per message forwarded. */
export const draftKey = (what: ComposeWhat) => (what.kind === "forward" ? `forward:${what.id}` : "compose");
export const hasWords = (d: ComposeDraft | undefined) => !!d && Object.values(d).some((v) => v.trim() !== "");
