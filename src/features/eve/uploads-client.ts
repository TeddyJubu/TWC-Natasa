// The browser's side of Eve's attached pictures: shrink one as the page that takes that kind of file does, and send it
// through that page's upload route with the `eve` marker so it is kept for the chat instead of applied at once.
import { postApi } from "@/app/api";
import { FEED_RESIZE, FLYER_RESIZE, LOGO_RESIZE, PORTRAIT_RESIZE, resizeImage } from "@/app/resize-image";
import { checkLogo } from "@/features/admin/format";

export type EveUploadKind = "member-photo" | "event-cover" | "neighborhood-logo" | "event-flyer";
export type EveUploadMeta = { id: string; kind: EveUploadKind; bytes: number; width: number; height: number };

/** What a picture can be for, and what the message field then asks for. */
export const UPLOAD_KINDS: readonly { value: EveUploadKind; label: string; ask: string }[] = [
  { value: "member-photo", label: "Member photo", ask: "Which member?" },
  { value: "event-cover", label: "Event cover", ask: "Which event?" },
  { value: "neighborhood-logo", label: "Neighborhood logo", ask: "Which neighborhood?" },
  { value: "event-flyer", label: "Event flyer", ask: "Add anything about this event, or just send it." },
];
/** What the row says once a picture is chosen to be read: the one kind a model looks at, said where she chooses it. */
export const READS_PICTURE: Partial<Record<EveUploadKind, string>> = { "event-flyer": "Eve reads this picture to fill in the event." };
/** What sending says with a flyer attached and nothing typed. */
export const FLYER_MESSAGE = "Make a draft event from this flyer.";
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** What the picker offers, before she says what it is for: a logo is held to PNG or WebP after that (checkLogo). */
export const PICTURE_ACCEPT = IMAGE_TYPES.join(",");
/** Why a file is no picture at all, whatever it is for; undefined when it is one. */
export const notAPicture = (file: File) => (IMAGE_TYPES.includes(file.type) ? undefined : "Please choose a JPG, PNG or WebP image.");
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** The picked file, shrunk upright with the page's own resize options and checked as it checks it. */
export async function prepareUpload(picked: File, kind: EveUploadKind): Promise<File> {
  if (kind === "neighborhood-logo") {
    checkLogo(picked);
    const file = await resizeImage(picked, LOGO_RESIZE);
    checkLogo(file);
    return file;
  }
  const wrong = notAPicture(picked);
  if (wrong) throw new Error(wrong);
  const file = await resizeImage(picked, kind === "event-flyer" ? FLYER_RESIZE : kind === "event-cover" ? FEED_RESIZE : PORTRAIT_RESIZE);
  if (file.size > MAX_IMAGE_BYTES) throw new Error("That image is over 5 MB. Please choose a smaller one.");
  return file;
}

/** Sends the prepared file through its page's upload route, staged for Eve, and answers only its opaque id and facts. */
export function sendUpload(file: File, kind: EveUploadKind): Promise<EveUploadMeta> {
  const form = new FormData();
  form.set("eve", "1");
  form.set("file", file);
  if (kind === "neighborhood-logo") return postApi<EveUploadMeta>("/api/neighborhood-logos", form);
  form.set("kind", kind);
  return postApi<EveUploadMeta>("/api/images", form);
}
