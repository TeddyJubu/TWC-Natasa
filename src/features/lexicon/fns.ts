// Lexicon server functions. Each handler lazy-imports its server code (kept out of the client bundle) and runs it
// through serve(), which supplies this request's database and signed-in actor; lexicon.server.ts checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const field = (input: unknown, key: string): unknown => (typeof input === "object" && input ? (input as Record<string, unknown>)[key] : undefined);
const slugOf = (input: unknown) => { const s = field(input, "slug"); return typeof s === "string" ? s : ""; };

/** The directory's cards: approved members and admins only; another signed-in account gets [], a signed-out caller 401. */
export const lexiconDirectoryFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon.server")]);
  return serve(m.lexiconDirectory);
});

/** /members/:slug's profile, or null (the route's 404). */
export const lexiconProfileFn = createServerFn()
  .validator((input: unknown) => ({ slug: slugOf(input) }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon.server")]);
    return serve((c) => m.lexiconProfile(c, data.slug));
  });

/** Who else shares one of her favorites ("Me too"). */
export const meTooFn = createServerFn()
  .validator((input: unknown) => ({ slug: slugOf(input), prompt: field(input, "prompt") }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon.server")]);
    return serve((c) => m.meToo(c, data));
  });

export const ownLexiconFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon.server")]);
  return serve(m.ownLexicon);
});

export const saveLexiconFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon.server")]);
    return serve((c) => m.saveLexicon(c, data));
  });

/** Admins only: a member's tier, founding and ambassador flags. */
export const setMemberTierFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon.server")]);
    return serve((c) => m.setMemberTier(c, data));
  });
