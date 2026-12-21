// The home page's member number. Public (pin-open.ts): the answer is one number, no member's data.
import { createServerFn } from "@tanstack/react-start";

export const openMemberCountFn = createServerFn().handler(async (): Promise<number | null> => {
  const m = await import("./count.server");
  return m.memberCount();
});
