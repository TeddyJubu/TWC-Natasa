// Neighborhood server functions (see src/features/members/fns.ts for the pattern).
import { createServerFn } from "@tanstack/react-start";

export const neighborhoodsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./neighborhoods.server")]);
  return serve(m.listNeighborhoods);
});

/**
 * Her address, ZIP code or neighborhood, typed, matched against the club's own data (place-match.ts). A POST, so the text
 * is in the body and never in an address; it is read once and kept nowhere (neighborhoods.server.ts).
 */
export const findNeighborhoodFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input as Record<string, unknown>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./neighborhoods.server")]);
    return serve((c) => m.findNeighborhood(c, data));
  });
