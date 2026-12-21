// Files Eve hands back to the admin: a download card in her chat for what an admin page offers as a download (the
// applications, members, form-answer and RSVP CSVs, a mail attachment). The server reads the file's facts through the
// page's own function and keeps the card for her chat; Eve is told only those facts. The admin presses Download
// herself and her browser fetches the file from the same function or route the page uses, with its own checks, so a
// file's rows or bytes, and any link that opens it, never reach the model. A download is a read: no confirm card, and
// it is recorded where the page's own download is (the attachment route writes mail.attachment_downloaded).
import { randomUUID } from "node:crypto";
import { adminCsv } from "@/features/admin/admin.server";
import { rsvpCsv, STATUS_LABEL } from "@/features/cal/admin-state";
import { adminEvent, adminRsvps } from "@/features/cal/cal.server";
import { RSVP_STATUSES } from "@/features/cal/types";
import { formResponsesCsv } from "@/features/forms/forms.server";
import { openMail, placeOf } from "@/features/mail/mail.server";
import { ATTACHMENT_MAX } from "@/features/mail/routes.server";
import type { Ctx } from "@/server/context.server";
import { AccessError, requireAdmin } from "@/server/guard";
import { HttpError, rateLimit } from "@/server/request";
import { isObject, oneOf, str } from "@/server/validate";
import { readWhole, type EveOperation } from "../define.server";
import { csvShape, type DownloadOffer, type DownloadRequest } from "../download-file";

const FILES = ["applications", "members", "form_answers", "rsvps", "mail_attachment"] as const;
type FileKind = (typeof FILES)[number];

/**
 * The page's own function each file is fetched from by the admin's browser (coverage.test.ts counts these as Eve's).
 * The three server CSVs are also what the card's facts are read through, below; the RSVP CSV is made in the browser
 * from the page's RSVP read, and the attachment comes from the Mail page's own route.
 */
export const FETCHED_FROM: Record<FileKind, string> = {
  applications: "features/admin/admin.server.ts#adminCsv",
  members: "features/admin/admin.server.ts#adminCsv",
  form_answers: "features/forms/forms.server.ts#formResponsesCsv",
  rsvps: "features/cal/admin-state.ts#rsvpCsv",
  mail_attachment: "features/mail/routes.server.ts#gmailAttachmentRequest",
};

/** Download cards Eve may hand one admin in ten minutes: one every twenty seconds, more than anyone downloads by hand, so only a loop meets it. */
export const DOWNLOAD_LIMIT = 30;
const WINDOW_MS = 10 * 60_000;
let downloads = rateLimit(DOWNLOAD_LIMIT, WINDOW_MS);
/** A card stays an hour, as long as a change waits for Confirm; the file is read afresh whenever she presses Download. */
export const OFFER_MS = 60 * 60_000;
/** The newest cards she keeps at once; an older one gives way. */
const OFFERS_KEPT = 10;
/** In memory, like the limits and Eve's grants: a restart clears the cards, and she asks Eve again. */
const offers = new Map<string, DownloadOffer[]>();
/** For tests: the limit and the cards start again. */
export function resetDownloads(): void {
  downloads = rateLimit(DOWNLOAD_LIMIT, WINDOW_MS);
  offers.clear();
}

type Facts = Omit<DownloadOffer, "id" | "madeAt">;

async function factsOf(c: Ctx, file: FileKind, i: Record<string, unknown>): Promise<Facts> {
  if (file === "applications" || file === "members") {
    const { filename, csv } = adminCsv(c, { kind: file });
    return { label: file === "applications" ? "The applications" : "The members", name: filename, ...csvShape(csv), request: { kind: file } };
  }
  if (file === "form_answers") {
    const { filename, csv } = formResponsesCsv(c, { id: i.form });
    const form = c.db.prepare("select name from custom_forms where id = ?").get(String(i.form)) as { name: string };
    return { label: `The answers to “${form.name}”`, name: filename, ...csvShape(csv), request: { kind: "form_answers", id: String(i.form) } };
  }
  if (file === "rsvps") {
    const business = i.business === undefined ? undefined : str(i.business, "business", 100);
    const status = i.status === undefined ? undefined : oneOf(i.status, RSVP_STATUSES, "status");
    const event = await adminEvent(c, { uid: i.uid, business });
    // The page's own filter ("Show"), then its own CSV: what she would download there with the same choice.
    const rows = (await adminRsvps(c, { uid: event.uid, business })).filter((r) => !status || r.status === status);
    if (!rows.length) throw new AccessError(`${event.title} has no RSVPs${status ? ` answered ${STATUS_LABEL[status]}` : ""} to download.`, 404);
    return {
      label: `The RSVPs for “${event.title}”${status ? `, ${STATUS_LABEL[status]} only` : ""}`, name: `${event.slug}-rsvps.csv`, ...csvShape(rsvpCsv(rows)),
      request: { kind: "rsvps", uid: event.uid, slug: event.slug, ...(business ? { business } : {}), ...(status ? { status } : {}) },
    };
  }
  // The message's attachment list, as the Mail page shows it, never the attachment: the bytes are read only when she
  // presses Download, by the route that refuses Spam, a part that isn't there and anything over its limit.
  const message = await openMail(c, { id: i.message }, { markRead: false, allowBin: true });
  if (placeOf(message) === "spam") throw new AccessError("That message is in Spam, where its attachments aren’t downloaded. Move it out of Spam first.", 404);
  const attached = message.files.find((f) => f.part === i.part);
  if (!attached) throw new AccessError("That message has no such attachment. Its attachments are open_mail's files.", 404);
  if (attached.size > ATTACHMENT_MAX) throw new AccessError("That attachment is too large to download here. Open the message in Gmail.", 400);
  return { label: `The attachment “${attached.name}”`, name: attached.name, size: attached.size, request: { kind: "mail_attachment", message: message.id, part: attached.part } };
}

/** Prepares a download card for the admin's chat; Eve is told the card's facts and nothing of the file. */
async function offerDownload(c: Ctx, input: unknown, now = Date.now()): Promise<Record<string, unknown>> {
  const me = requireAdmin(c.db, c.actor);
  const i = isObject(input) ? input : {};
  const file = oneOf(i.file, FILES, "file");
  if (!downloads(me.id, undefined, now)) {
    const minutes = Math.max(1, Math.ceil(downloads.opensIn(me.id, now) / 60_000));
    throw new HttpError(`That’s ${DOWNLOAD_LIMIT} downloads prepared in ten minutes, Eve’s limit. It opens again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`, 429);
  }
  const facts = await factsOf(c, file, i);
  const offer: DownloadOffer = { id: randomUUID(), madeAt: new Date(now).toISOString(), ...facts };
  offers.set(me.id, [...live(me.id, now), offer].slice(-OFFERS_KEPT));
  const { label, name, rows, columns, size } = offer;
  return {
    ready: true, label, name, ...(rows !== undefined ? { rows, columns } : {}), ...(size !== undefined ? { size } : {}),
    said: "A download card for it is on the admin's screen now. She presses Download herself; the file goes from the page's own download to her browser and never to you.",
  };
}

const live = (admin: string, now: number) => (offers.get(admin) ?? []).filter((o) => now - Date.parse(o.madeAt) < OFFER_MS);

/** This admin's download cards, oldest first: listed beside her waiting changes, so a reload or another tab keeps them. */
export function listDownloads(c: Ctx, now = Date.now()): DownloadOffer[] {
  const me = requireAdmin(c.db, c.actor);
  const kept = live(me.id, now);
  if (kept.length) offers.set(me.id, kept);
  else offers.delete(me.id);
  return kept;
}

/** Her Dismiss: the card goes, for her alone. */
export function dismissDownload(c: Ctx, id: unknown): { ok: true } {
  const me = requireAdmin(c.db, c.actor);
  const kept = offers.get(me.id) ?? [];
  if (typeof id !== "string" || !kept.some((o) => o.id === id)) throw new AccessError("That download isn’t here any more.", 404);
  offers.set(me.id, kept.filter((o) => o.id !== id));
  return { ok: true };
}

export type { DownloadOffer, DownloadRequest };

export const DOWNLOAD_OPS: Record<string, EveOperation> = {
  offer_download: readWhole("downloads", "Put a download card in the admin's chat for a file an admin page offers", `{ file: "applications" | "members" | "form_answers" | "rsvps" | "mail_attachment", form?: id (form_answers: list_forms' id), uid?: string, business?: string, status?: "GOING" | "MAYBE" | "NOT_GOING" (rsvps: the event, and the page's Show filter when she named one), message?: id, part?: string (mail_attachment: open_mail's id and one of its files[].part) } (you get the file's name and, for a CSV, its rows and columns, never its contents; the admin presses Download on the card herself)`,
    (c, i) => offerDownload(c, i)),
};
