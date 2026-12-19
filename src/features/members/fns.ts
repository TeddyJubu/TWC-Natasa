// Member server functions. Each handler lazy-imports its server code (kept out of the client bundle) and runs
// it through serve(), which supplies this request's database and signed-in actor.
import { createServerFn } from "@tanstack/react-start";
import { catalogueFromSlug } from "./map";

const pass = <T,>(input: unknown) => input as T;

export const directoryFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
  return serve(m.directory);
});

/** /members/:slug: members and admins only (the server checks); a slug without a catalogue number is null. */
export const memberPageFn = createServerFn()
  .validator((input: unknown) => ({ slug: typeof input === "object" && input && typeof (input as { slug?: unknown }).slug === "string" ? (input as { slug: string }).slug : "" }))
  .handler(async ({ data }) => {
    const n = catalogueFromSlug(data.slug);
    if (n === null) return null;
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
    return serve((c) => m.memberPage(c, n));
  });

export const ownProfileFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
  return serve(m.ownProfile);
});

export const introsFn = createServerFn()
  .validator((input: unknown) => ({ neighborhood: typeof input === "object" && input && typeof (input as { neighborhood?: unknown }).neighborhood === "string" ? (input as { neighborhood: string }).neighborhood : null }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
    return serve((c) => m.intros(c, data.neighborhood));
  });

export const saveProfileFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
    return serve((c) => m.saveProfile(c, data));
  });

export const removePortraitFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
  return serve(m.removePortrait);
});

/** Her answer to "Is this you?" about the photo waiting for her (its stored name, as `ownProfile` gave it). */
export const answerWaitingPhotoFn = createServerFn({ method: "POST" })
  .validator(pass<{ path: string; mine: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./waiting-photo.server")]);
    return serve((c) => m.answerWaitingPhoto(c, data));
  });

export const removeCoverFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
  return serve(m.removeCover);
});

export const removeLogoFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./members.server")]);
  return serve(m.removeLogo);
});
