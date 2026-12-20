// What the chat and the server both hold a message to, so the chat can say it before sending and keep her draft.

/** One message, as sent: 32 KB, about 5,000 words, so a whole email or event brief can be pasted in. */
export const MAX_MESSAGE_BYTES = 32 * 1024;
export const MESSAGE_TOO_LONG = `That message is over ${MAX_MESSAGE_BYTES / 1024} KB, the most Eve takes at once. Send it in parts.`;

/** At most 50 records in one batch card: long enough for a whole inbox list, short enough to read and confirm once. */
export const BATCH_MAX = 50;
/** A decision's body: its id and answer, and the card's `seen`, which for a batch carries one 32-character digest per record. */
export const DECISION_BYTES = 512 + 33 * BATCH_MAX;
