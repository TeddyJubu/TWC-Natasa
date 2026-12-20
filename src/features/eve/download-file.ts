// A file Eve hands back to the admin (a download card): what the server says it is, and how her browser fetches it from
// the page's own function. Shared by the server (ops/downloads.server.ts) and the chat; nothing here reads a file.
import type { RsvpStatus } from "@/features/cal/types";

/** What the admin's browser asks for, read from the server's offer: never from the model's words. */
export type DownloadRequest =
  | { kind: "applications" | "members" }
  | { kind: "form_answers"; id: string }
  | { kind: "rsvps"; uid: string; slug: string; business?: string; status?: RsvpStatus }
  | { kind: "mail_attachment"; message: string; part: string };

/** One download card, as the server lists it to the admin's own chat. `rows` and `columns` are a CSV's, counted when Eve prepared it. */
export type DownloadOffer = {
  id: string; label: string; name: string; rows?: number; columns?: number; size?: number; madeAt: string; request: DownloadRequest;
};

/**
 * A CSV's data rows (the header not counted) and columns, as toCsv writes it: quoted cells may hold commas and line
 * breaks, so only those outside quotes count. A doubled quote inside a cell toggles twice and changes nothing.
 */
export function csvShape(csv: string): { rows: number; columns: number } {
  const text = csv.replace(/^\uFEFF/, "").replace(/(\r\n)+$/, "");
  if (!text) return { rows: 0, columns: 0 };
  let quoted = false;
  let lines = 1;
  let columns = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "\n") lines++;
    else if (!quoted && ch === "," && lines === 1) columns++;
  }
  return { rows: lines - 1, columns };
}

/** A file's size in words, as the Mail page writes it. */
export const sizeWords = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`);
