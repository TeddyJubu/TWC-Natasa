// "Introduce me" server function; its handler lazy-imports the server code and runs it through serve().
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

/** The listed members she can introduce member `a` to, herself and `a` left out: approved members and admins only. */
export const introductionChoicesFn = createServerFn()
  .validator(pass<{ a: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./introductions.server")]);
    return serve((c) => m.introductionChoices(c, data));
  });

/** What an introduction says; the browser adds `attempt`, its own mark, so one sent again after a lost answer is one. */
export type Introduction = { a: number; b: number; note?: string; attempt?: string };

/** Introduces member `a` to member `b` (catalogue numbers) with an optional line: approved members and admins only. */
export const introduceFn = createServerFn({ method: "POST" })
  .validator(pass<Introduction>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./introductions.server")]);
    return serve((c) => m.introduce(c, data));
  });
