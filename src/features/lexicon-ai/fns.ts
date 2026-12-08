// The Lexicon AI parts' server functions (SYE-94). Each handler lazy-imports its server code and runs it through serve();
// lexicon-ai.server.ts checks who asks. "Help me write it" itself is a body-taking route, /api/lexicon/help.
import { createServerFn } from "@tanstack/react-start";

/** Her drafts left today, or null when the helper is off for her (no button). */
export const helperStateFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon-ai.server")]);
  return serve(m.helperState);
});

/** "You both" in one sentence for this reader on a member's page, or null (the page keeps the facts' line). */
export const youBothSummaryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const slug = typeof input === "object" && input ? (input as Record<string, unknown>).slug : undefined;
    return { slug: typeof slug === "string" ? slug.slice(0, 200) : "" };
  })
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./lexicon-ai.server")]);
    return serve((c) => m.youBothSummary(c, data.slug));
  });
