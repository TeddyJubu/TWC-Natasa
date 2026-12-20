// /admin/photos without its screen: who a photo can be for, the suggestion a file's name makes, and the two writes.
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { postApi } from "@/app/api";
import { removeMemberPhotoFn } from "./fns";
import type { AdminApplication, AdminMember, ImportedMember } from "./queries";

/** Someone a photo can be for: a member's account, or an imported record or approved application nobody has claimed (`waits`: no account yet).
 * `closed`: an applicant not approved any more, listed only to take away the photo that still waits for her. */
type Of = { member: string } | { imported: string } | { application: string };
export type Person = { key: string; of: Of; name: string; email: string; waits: boolean; status: string; closed?: boolean; photo?: string; waiting: WaitingPhoto[] };
/** One put up before she had an account, until she says whether it is her; only to take away, by what it waits on. */
export type WaitingPhoto = { of: Of; url: string };

const photoUrl = (path: string | null) => (path ? `/media/avatars/${path}` : undefined);

/** Everyone a photo can be for, by name. A declined account is left out, unless it has a photo to take away. */
export function photoPeople(members: AdminMember[], imported: ImportedMember[], applications: Pick<AdminApplication, "id" | "full_name" | "email" | "status" | "photo_path" | "awaits_account">[] = []): Person[] {
  return [
    ...members.filter((m) => m.status !== "declined" || m.avatar_path || m.waiting_photos.length).map((m): Person => ({
      key: `member:${m.id}`, of: { member: m.id }, name: m.full_name.trim() || "Unnamed member", email: m.email ?? "", waits: false, status: m.status, photo: photoUrl(m.avatar_path),
      waiting: m.waiting_photos.map(({ path, ...of }) => ({ of, url: photoUrl(path)! })),
    })),
    ...imported.map((m): Person => ({
      key: `imported:${m.id}`, of: { imported: m.id }, name: m.full_name.trim() || "Unnamed member", email: m.email, waits: true, status: "", photo: photoUrl(m.avatar_path), waiting: [],
    })),
    ...applications.filter((a) => a.awaits_account).map((a): Person => ({
      key: `application:${a.id}`, of: { application: a.id }, name: a.full_name.trim() || "Unnamed applicant", email: a.email, waits: true, status: a.status, closed: a.status !== "approved", photo: photoUrl(a.photo_path), waiting: [],
    })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/** She has one, on her profile or waiting for her. */
export const hasPhoto = (p: Person) => !!p.photo || p.waiting.length > 0;

const letters = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}]/gu, "");

/**
 * The one person whose whole name is in the file's name ("jane-doe_2.jpg" and "JaneDoe.png" for Jane Doe), or nobody
 * when none or several are. Only ever offered: the admin says whether it is her. The picture itself is never read.
 */
export function suggestPerson(fileName: string, people: Person[]): Person | undefined {
  const file = letters(fileName.replace(/\.[^.]*$/, ""));
  const found = people.filter((p) => {
    const name = p.name.replace(/\(.*?\)/g, " ").trim(); // "(Demo)"
    return /\S\s+\S/.test(name) && letters(name).length >= 5 && file.includes(letters(name));
  });
  return found.length === 1 ? found[0] : undefined;
}

/** Sends one prepared photo (`prepareImage`) for her; the page refreshes once the run is over (`refreshPhotos`). */
export function saveMemberPhoto(person: Person, file: File): Promise<{ saved: true }> {
  const form = new FormData();
  form.set("kind", "member-photo");
  for (const [key, id] of Object.entries(person.of)) form.set(key, id);
  form.set("file", file);
  return postApi("/api/images", form);
}

/** Every screen that shows her portrait, and her star, whose cover needs one; Home counts who has none. */
export const refreshPhotos = (qc: QueryClient) =>
  Promise.all([["admin", "members"], ["admin", "imported-members"], ["admin", "applications"], ["admin", "home"], ["directory"], ["intros"], ["public-profiles"], ["lexicon"], ["profile"], ["feed"]]
    .map((queryKey) => qc.invalidateQueries({ queryKey })));

export const useRemoveMemberPhoto = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (of: Person["of"]) => removeMemberPhotoFn({ data: { ...of, confirm: true } }), onSettled: () => refreshPhotos(qc) });
};
