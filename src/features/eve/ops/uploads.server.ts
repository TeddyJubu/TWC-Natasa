// Eve's picture operations: set a member's photo, an event's cover or a neighborhood's logo from a picture the admin
// attached in the chat. Each write uses the page's own domain function and confirm card; the model only ever sends the
// upload's opaque id, never its bytes or address.
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { AccessError } from "@/server/guard";
import { bad, isObject, str } from "@/server/validate";
import { saveNeighborhoodLogo } from "@/features/admin/admin.server";
import { NOT_APPROVED, photoTarget, setMemberPhoto, SIGNED_UP_SINCE } from "@/features/admin/member-photo.server";
import { adminEvent, changePreview, saveAdminEvent, type ChangePreview } from "@/features/cal/cal.server";
import { card, changeCard, memberLabel, memberRow, missing, NO_EMAIL, who, type CardRow, type In } from "../cards.server";
import { read, write } from "../define.server";
import { listUploads, uploadBytes, uploadFor } from "@/features/eve/uploads.server";

const portrait = (path: string) => `/media/avatars/${path}`;
const logoUrl = (path: string) => `/media/neighborhood-logos/${path}`;

type PhotoSubject = { label: string; name: string; waits: boolean };
function photoSubject(db: DB, target: ReturnType<typeof photoTarget>): PhotoSubject {
  if (target.kind === "member") {
    const m = memberRow(db, target.id);
    return { label: memberLabel(m), name: m.name?.trim() || "this member", waits: false };
  }
  const row = target.kind === "imported"
    ? db.prepare("select full_name as name, email from legacy_members where legacy_id = ?").get(target.id)
    : db.prepare("select full_name as name, email from applications where id = ?").get(target.id);
  const person = row as { name: string | null; email: string | null } | undefined;
  return {
    label: `${target.kind === "imported" ? "Imported member:" : "Application from"} ${who(person?.name, person?.email)}`,
    name: person?.name?.trim() || (target.kind === "imported" ? "this imported member" : "this applicant"),
    waits: true,
  };
}

/** The event save's input for a cover: the upload's stored address, never one the model sent. */
function coverInput(c: Ctx, raw: unknown) {
  if (!isObject(raw) || typeof raw.uid !== "string" || !raw.uid) throw bad("event");
  if (!Number.isInteger(raw.version)) throw bad("event");
  const i = raw;
  // A flyer is an event cover too: for an event that exists already, the flyer can be its cover.
  const upload = uploadFor(c, i.upload, ["event-cover", "event-flyer"]);
  if (!upload.coverUrl) throw new AccessError("That picture has expired. Attach it again.", 409);
  const business = typeof i.business === "string" && i.business ? { business: i.business } : {};
  const input: In = { uid: i.uid, version: i.version, ...business, event: { coverImageUrl: upload.coverUrl } };
  return { input, business };
}
const coverCard = (input: In, preview: ChangePreview) => {
  const made = changeCard(input, preview);
  return { ...made, notes: [...made.notes, "Shows on the event’s page and in its cards."] };
};

export const UPLOAD_OPS = {
  list_uploads: read("uploads", "List pictures the admin attached in this chat that can still be used (their upload id, kind, byte size and pixel dimensions; each is kept for 60 minutes)", "{}", (c) => listUploads(c)),

  set_member_photo: write("uploads", "Set a member's photo",
    "{ member } (her id from list_members) or { imported } (a record's id from list_imported_members) or { application } (an approved application's id from list_applications), upload: the opaque id of a member-photo picture attached in this chat (list_uploads lists them)",
    (c, i) => {
      const input = isObject(i) ? i : {};
      const target = photoTarget(c.db, input);
      const upload = uploadFor(c, input.upload, "member-photo");
      setMemberPhoto(c, { [target.kind]: target.id }, uploadBytes(upload));
    }, {
      card: {
        keys: ["member", "imported", "application", "upload"],
        describe: (c, i) => {
          const target = photoTarget(c.db, i);
          if (target.claimed) throw new AccessError(SIGNED_UP_SINCE, 409);
          if (target.refused) throw new AccessError(NOT_APPROVED, 409);
          const upload = uploadFor(c, i.upload, "member-photo");
          const subject = photoSubject(c.db, target);
          const waits = target.kind !== "member";
          const rows: CardRow[] = [{
            label: "Photo",
            before: target.photo ? (waits ? "Waiting for her to say it is her" : "On her profile") : "None",
            after: "New photo",
            ...(target.photo ? { beforeImage: portrait(target.photo) } : {}),
            afterImage: upload.preview,
          }];
          return card(subject.label, rows, { emails: "", notes: [
            waits
              ? "She hasn’t signed up yet: only admins see it until she signs up with her email. Then her account page asks her if it is her, and it is on her profile when she says yes."
              : "Shows on her profile, her directory card while she is listed, and wherever her portrait appears.",
            target.photo && (waits ? "Used instead of the photo waiting for her." : "Replaces the photo she has now."),
            target.photo ? "There is no Undo: the photo it replaces is deleted." : "There is no Undo for this change.",
            NO_EMAIL,
          ] });
        },
      },
      outcome: (c, i) => {
        const target = photoTarget(c.db, i);
        const subject = photoSubject(c.db, target);
        return { text: subject.waits ? `Set the photo waiting for ${subject.name}.` : `Set ${subject.name}’s photo.`, ok: true };
      },
    }),

  set_neighborhood_logo: write("uploads", "Set a neighborhood's logo",
    "{ slug, upload: the opaque id of a neighborhood-logo picture attached in this chat (list_uploads lists them) }",
    (c, i) => {
      const input = isObject(i) ? i : {};
      const upload = uploadFor(c, input.upload, "neighborhood-logo");
      saveNeighborhoodLogo(c, str(input.slug, "slug", 100), uploadBytes(upload));
    }, {
      card: {
        keys: ["slug", "upload"],
        describe: (c, i) => {
          const slug = str(i.slug, "slug", 100);
          const stored = c.db.prepare("select name, logo_path from neighborhoods where slug = ?").get(slug) as { name: string; logo_path: string | null } | undefined;
          if (!stored) throw missing("neighborhood");
          const upload = uploadFor(c, i.upload, "neighborhood-logo");
          return card(`Neighborhood: ${stored.name} (/neighborhoods/${slug})`, [{
            label: "Logo",
            before: stored.logo_path ? "Current logo" : "None",
            after: "New logo",
            ...(stored.logo_path ? { beforeImage: logoUrl(stored.logo_path) } : {}),
            afterImage: upload.preview,
          }], { about: `Neighborhood: ${stored.name}`, emails: "", notes: [
            `Shows as the logo for ${stored.name} on its page and wherever the neighborhood appears.`,
            stored.logo_path && "Replaces the logo it has now.",
            stored.logo_path ? "There is no Undo: the logo it replaces is deleted." : "There is no Undo for this change.",
          ] });
        },
      },
      outcome: (c, i) => {
        const row = c.db.prepare("select name from neighborhoods where slug = ?").get(isObject(i) ? String(i.slug) : "") as { name: string } | undefined;
        return { text: `Set the logo for ${row?.name ?? "the neighborhood"}.`, ok: true };
      },
    }),

  set_event_cover: write("uploads", "Set an event's cover",
    "{ uid, version, upload: the opaque id of an event-cover or event-flyer picture attached in this chat (list_uploads lists them), business?: string } (version: the event's version as get_event or list_events gave it)",
    async (c, i, agreed) => {
      const { input } = coverInput(c, i);
      return saveAdminEvent(c, input, agreed && ((about) => agreed(() => coverCard(input, about))));
    }, {
      card: {
        keys: ["uid", "version", "business", "upload"],
        describe: async (c, i) => {
          const { input } = coverInput(c, i);
          return coverCard(input, await changePreview(c, input));
        },
      },
      undo: async (c, i) => {
        if (!isObject(i) || typeof i.uid !== "string" || !i.uid || !Number.isInteger(i.version)) return null;
        const { input, business } = coverInput(c, i);
        const event = await adminEvent(c, { uid: i.uid, ...business });
        const was = event.coverImageUrl;
        if ((input.event as { coverImageUrl?: string | null }).coverImageUrl === was) return null;
        // The save after this one is the version the event will have: update_event is the page's own way back.
        return { operation: "update_event", input: { uid: i.uid, version: (i.version as number) + 1, ...business, event: { coverImageUrl: was } } };
      },
      outcome: () => ({ text: "Changed the event’s cover. No guest is emailed.", ok: true }),
    }),
};
