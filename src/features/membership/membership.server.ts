// Server-only: the membership read model the browser asks for (src/server/entitlements.ts holds the rules).
import type { Ctx } from "@/server/context.server";
import { entitlements } from "@/server/entitlements";
import type { Entitlements } from "./plans";

/** What she may do by tier. Any signed-in account; the answer is hers alone. */
export const myEntitlements = ({ db, actor }: Ctx): Entitlements => entitlements(db, actor);
