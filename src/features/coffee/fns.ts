// Book a coffee server function; its handler lazy-imports the server code and runs it through serve().
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

/** Asks a listed member (catalogue number) for a coffee, with an optional line: members whose tier has it, and admins. */
export const bookCoffeeFn = createServerFn({ method: "POST" })
  .validator(pass<{ member: number; note?: string; /** The browser's own mark, so one sent again after a lost answer is one. */ attempt?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./coffee.server")]);
    return serve((c) => m.bookCoffee(c, data));
  });
