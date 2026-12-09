// Account → Notifications' server functions (TWCN-19). Each lazy-imports its server code and runs it through serve(),
// which supplies this request's database and signed-in actor.
import { createServerFn } from "@tanstack/react-start";

export const notificationsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./prefs.server")]);
  return serve((c) => m.notificationsView(c));
});

export const setNotificationPrefFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input as { group: string; email?: string; inApp?: boolean })
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./prefs.server")]);
    return serve((c) => m.setNotificationPref(c, data));
  });

export const bellFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./bell.server")]);
  return serve((c) => m.bellView(c));
});

export const markBellReadFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input as { ids?: number[]; all?: true })
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./bell.server")]);
    return serve((c) => m.markBellRead(c, data));
  });
