import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Profile, ProfileData } from "./queries";
import { postApi } from "@/app/api";
import { COVER_RESIZE, LOGO_RESIZE, PORTRAIT_RESIZE, resizeImage } from "@/app/resize-image";
import { answerWaitingPhotoFn, removeCoverFn, removeLogoFn, removePortraitFn, saveProfileFn } from "./fns";
import type { ProfilePatch } from "./members.server";

export type { ProfilePatch };

/** Saves her own card (the server takes the id from the session). */
export const saveProfile = (_id: string, patch: ProfilePatch): Promise<Profile> => saveProfileFn({ data: patch });

// The server checks the bytes again; these give members a clear message before the upload.
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"];

type ImageKind = "avatar" | "logo" | "cover";
const RESIZE = { avatar: PORTRAIT_RESIZE, logo: LOGO_RESIZE, cover: COVER_RESIZE } as const;

/** A picked portrait, logo or cover image as it will be sent: a JPG, PNG or WebP, shrunk and upright, within the server's limit. */
export async function prepareImage(picked: File, kind: ImageKind): Promise<File> {
  if (!AVATAR_TYPES.includes(picked.type)) throw new Error("Please choose a JPG, PNG or WebP image.");
  const file = await resizeImage(picked, RESIZE[kind]);
  if (file.size > AVATAR_MAX_BYTES) throw new Error("That image is over 5 MB. Please choose a smaller one.");
  return file;
}

/** Uploads a portrait, logo or cover image to her own folder, shrunk and upright first; the server points her card at it. */
async function uploadImage(picked: File, kind: ImageKind): Promise<Profile> {
  const file = await prepareImage(picked, kind);
  const form = new FormData();
  form.set("kind", kind);
  form.set("file", file);
  return postApi<Profile>("/api/images", form);
}

export const uploadAvatar = (_id: string, file: File): Promise<Profile> => uploadImage(file, "avatar");

/** Optional business logo (0005), stored beside her portrait. */
export const uploadLogo = (_id: string, file: File): Promise<Profile> => uploadImage(file, "logo");

/** The cover image of her page (0082), stored beside her portrait. */
export const uploadCover = (_id: string, file: File): Promise<Profile> => uploadImage(file, "cover");

/** Clears the logo, then the server deletes the file. */
export const removeLogo = (_id: string, _path: string): Promise<Profile> => removeLogoFn();

const refreshDirectory = (qc: QueryClient) =>
  Promise.all(["directory", "intros", "public-profiles", "lexicon"].map((key) => qc.invalidateQueries({ queryKey: [key] })));

/** What she reads by her constellation (src/server/reach.ts), the directory's keys included. */
const BY_CONSTELLATION = ["viewer", "directory", "intros", "public-profiles", "lexicon", "feed", "feed-post", "feed-new", "feed-people", "roster", "rooms", "room", "weekly", "market", "guestbook", "articles", "badges", "leads", "portfolio", "follows"];

/** She moved: what her old constellation showed her is dropped, never drawn again while the new answer loads, and what is on the page is read again. */
const moved = (qc: QueryClient) => Promise.all(BY_CONSTELLATION.map((key) => {
  qc.removeQueries({ queryKey: [key], type: "inactive" });
  return qc.invalidateQueries({ queryKey: [key] });
}));

export const saveProfileMutation = (qc: QueryClient, id: string) => ({
  mutationFn: (patch: ProfilePatch) => saveProfile(id, patch),
  onSuccess: (profile: Profile) => {
    const before = qc.getQueryData<ProfileData | null>(["profile", id])?.profile.neighborhood;
    qc.setQueryData<ProfileData | null>(["profile", id], (prev) => (prev ? { ...prev, profile } : prev));
    // The refreshes run in the background: Save settles once the row is saved, not once every invalidated read has answered.
    void (before === profile.neighborhood ? refreshDirectory(qc) : moved(qc));
  },
});

// Invalidate rather than write: a new portrait or logo path means a new image URL.
const refreshImages = (qc: QueryClient, id: string) =>
  Promise.all([qc.invalidateQueries({ queryKey: ["profile", id] }), refreshDirectory(qc)]);

export const uploadAvatarMutation = (qc: QueryClient, id: string) => ({
  mutationFn: (file: File) => uploadAvatar(id, file),
  onSuccess: () => refreshImages(qc, id),
});

export const useUploadLogo = (id: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (file: File) => uploadLogo(id, file), onSuccess: () => refreshImages(qc, id) });
};
export const useRemoveLogo = (id: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (path: string) => removeLogo(id, path), onSuccess: () => refreshImages(qc, id) });
};

export const useUploadCover = (id: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (file: File) => uploadCover(id, file), onSuccess: () => refreshImages(qc, id) });
};
/** Takes her cover image off; the server deletes the file. */
export const useRemoveCover = (id: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (): Promise<Profile> => removeCoverFn(), onSuccess: () => refreshImages(qc, id) });
};

/** Takes her own portrait off; the server deletes the file. */
export const useRemovePortrait = (id: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (): Promise<Profile> => removePortraitFn(), onSuccess: () => refreshImages(qc, id) });
};

/** "Is this you?": yes makes the waiting photo her portrait, no deletes it. A refusal (it changed since) reads again what is there. */
export const useAnswerWaitingPhoto = (id: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (answer: { path: string; mine: boolean }) => answerWaitingPhotoFn({ data: answer }), onSettled: () => refreshImages(qc, id) });
};

export const useSaveProfile = (id: string) => useMutation(saveProfileMutation(useQueryClient(), id));
export const useUploadAvatar = (id: string) => useMutation(uploadAvatarMutation(useQueryClient(), id));
