// The text of a Gmail message for admin Mail, and the copy of a reply put into Gmail's Sent (design TWCN-17 §1, §6).
// Text only: a message's text/plain part, else its HTML turned into text here, so nothing of a mail is ever rendered as
// HTML on the site and no remote image, script or tracking pixel loads.
import type { Part } from "@/server/gmail";

const decoder = (charset: string | undefined) => {
  try {
    return new TextDecoder(charset?.trim().replace(/^["']|["']$/g, "") || "utf-8");
  } catch {
    return new TextDecoder("utf-8");
  }
};

const header = (part: Part, name: string) => part.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
const charsetOf = (part: Part) => /charset\s*=\s*("?)([\w.:-]+)\1/i.exec(header(part, "content-type"))?.[2];
const isAttachment = (part: Part) => !!part.filename || /^attachment/i.test(header(part, "content-disposition"));

function* walk(part: Part | undefined): Generator<Part> {
  if (!part) return;
  yield part;
  for (const child of part.parts ?? []) yield* walk(child);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

/** HTML as plain text: no tag survives, block ends become line breaks, entities are decoded once. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (whole, name: string) => {
      if (name[0] === "#") {
        const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const bodyText = (part: Part) => decoder(charsetOf(part)).decode(Buffer.from(part.body?.data ?? "", "base64url"));

/** The message's text: its first text/plain part, else its first HTML part as text; null when it has neither. */
export function textOf(payload: Part | undefined): string | null {
  const parts = [...walk(payload)].filter((p) => !isAttachment(p) && p.body?.data);
  const plain = parts.find((p) => p.mimeType?.toLowerCase() === "text/plain");
  if (plain) return bodyText(plain);
  const html = parts.find((p) => p.mimeType?.toLowerCase() === "text/html");
  return html ? htmlToText(bodyText(html)) : null;
}

export type Attachment = { part: string; name: string; size: number; type: string };

/** The parts a reader would call attachments: a file name, a part id and some content. */
export function attachmentsOf(payload: Part | undefined): Attachment[] {
  return [...walk(payload)]
    .filter((p) => isAttachment(p) && p.partId && (p.body?.attachmentId || p.body?.data))
    .map((p) => ({ part: p.partId!, name: (p.filename || "attachment").slice(0, 200), size: p.body?.size ?? 0, type: (p.mimeType || "application/octet-stream").slice(0, 100) }));
}

export const partById = (payload: Part | undefined, partId: string) => [...walk(payload)].find((p) => p.partId === partId && isAttachment(p));

/** The UTF-8 bytes one encoded word carries: 60 base64 characters, so with `=?UTF-8?B?` and `?=` it is 72 of the 75. */
const WORD_BYTES = 45;

/** A header value as RFC 2047 when it isn't plain ASCII: as many encoded words as it takes, each within 75 characters
 *  and cut only between characters, so every word decodes on its own, one to a folded line (CRLF and a space, which
 *  is not part of the value), so no header line runs past the format's limit however long the value. */
export function encodeWord(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const words: string[] = [];
  let chunk = "";
  for (const char of clean) {
    if (Buffer.byteLength(chunk + char, "utf8") > WORD_BYTES) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

/** A From line's mailbox: the name as it is when it is plain words, quoted when it holds other ASCII, RFC 2047 when it
 *  isn't ASCII, and the address always bare in angle brackets. */
export function mailbox(name: string, address: string): string {
  const clean = name.replace(/[\r\n]+/g, " ").trim();
  if (!clean) return address;
  if (/^[\w!#$%&'*+/=?^`{|}~ -]+$/.test(clean)) return `${clean} <${address}>`;
  if (/^[\x20-\x7e]*$/.test(clean)) return `"${clean.replace(/["\\]/g, "\\$&")}" <${address}>`;
  return `${encodeWord(clean)} <${address}>`;
}

/** `fromName`: the display name the copy's From carries (senders.ts), the address then written bare. */
export type Copy = {
  from: string; fromName?: string; to: string; cc?: string; subject: string; text: string; date: Date; messageId: string; inReplyTo?: string; references?: string;
  files?: { name: string; type: string; data: Buffer }[];
};

const base64Lines = (bytes: Buffer) => (bytes.toString("base64").match(/.{1,76}/g) ?? [""]).join("\r\n");
const quotedName = (name: string) => name.replace(/[\r\n"\\]/g, "_");

/** The mail as Gmail's messages.insert takes it: RFC 822, base64url, plain text in UTF-8, and a forward's files. */
export function rawCopy(m: Copy): string {
  const head = [
    `From: ${m.fromName ? mailbox(m.fromName, m.from) : encodeWord(m.from)}`, `To: ${encodeWord(m.to)}`, ...(m.cc ? [`Cc: ${encodeWord(m.cc)}`] : []), `Subject: ${encodeWord(m.subject)}`,
    `Date: ${m.date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${m.messageId}`, ...(m.inReplyTo ? [`In-Reply-To: ${m.inReplyTo}`] : []), ...(m.references ? [`References: ${m.references}`] : []),
    "MIME-Version: 1.0",
  ];
  const textPart = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64Lines(Buffer.from(m.text, "utf8"))];
  if (!m.files?.length) return Buffer.from([...head, ...textPart].join("\r\n"), "utf8").toString("base64url");
  const boundary = `twc-${m.messageId.replace(/[^\w]/g, "").slice(0, 40)}`;
  const parts = [
    textPart.join("\r\n"),
    ...m.files.map((f) => [
      `Content-Type: ${f.type.replace(/[^\w.+/-]/g, "") || "application/octet-stream"}; name="${encodeWord(quotedName(f.name))}"`,
      `Content-Disposition: attachment; filename="${encodeWord(quotedName(f.name))}"`, "Content-Transfer-Encoding: base64", "", base64Lines(f.data),
    ].join("\r\n")),
  ];
  const body = [`Content-Type: multipart/mixed; boundary="${boundary}"`, "", ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`, ""];
  return Buffer.from([...head, ...body].join("\r\n"), "utf8").toString("base64url");
}
