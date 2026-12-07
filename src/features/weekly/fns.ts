// The weekly question's server functions. Each handler lazy-imports weekly.server.ts (kept out of the client bundle)
// and runs it through serve(), which supplies this request's database and signed-in actor; the domain code checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const slugOf = (input: unknown) => {
  const s = typeof input === "object" && input ? (input as Record<string, unknown>).slug : undefined;
  return typeof s === "string" ? s : "";
};

/** This week's question with her answer and the answers she may see (approved members and admins). */
export const weeklyQuestionFn = createServerFn().handler(async () => {
  const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly.server")]);
  return serve(w.weeklyQuestion);
});

export const answerWeeklyFn = createServerFn({ method: "POST" })
  .validator(pass<{ week: string; answer: string | null; revision?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly.server")]);
    return serve((c) => w.answerWeekly(c, data));
  });

/** Her answers as this reader may see them: what /members/:slug renders. */
export const profileWeeklyFn = createServerFn()
  .validator((input: unknown) => ({ slug: slugOf(input) }))
  .handler(async ({ data }) => {
    const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly.server")]);
    return serve((c) => w.profileWeekly(c, data.slug));
  });

/** Her Monday email for the question (weekly-email.server.ts): whether it is offered, and whether she gets it. */
export const weeklyEmailFn = createServerFn().handler(async () => {
  const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly-email.server")]);
  return serve(w.weeklyEmailSetting);
});

export const setWeeklyEmailFn = createServerFn({ method: "POST" })
  .validator(pass<{ on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly-email.server")]);
    return serve((c) => w.setWeeklyEmail(c, data));
  });

export const adminWeeksFn = createServerFn().handler(async () => {
  const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly.server")]);
  return serve(w.adminWeeks);
});

export const setWeeklyQuestionFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly.server")]);
    return serve((c) => w.setWeeklyQuestion(c, data));
  });

export const removeWeeklyQuestionFn = createServerFn({ method: "POST" })
  .validator(pass<{ week: string; confirm: boolean; answers?: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly.server")]);
    return serve((c) => w.removeWeeklyQuestion(c, data));
  });

export const removeWeeklyAnswerFn = createServerFn({ method: "POST" })
  .validator(pass<{ week: string; slug: string; confirm: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, w] = await Promise.all([import("@/server/context.server"), import("./weekly.server")]);
    return serve((c) => w.removeWeeklyAnswer(c, data));
  });
