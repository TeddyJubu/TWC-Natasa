import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { viewerQuery } from "@/features/members/queries";
import { EveLauncher } from "@/features/eve/EveLauncher";

/** Asks the server about this session only; anything but exactly `true` (including an error) counts as no. */
async function isAdmin(queryClient: QueryClient): Promise<boolean> {
  try {
    // The cached viewer the pages read too, so a hover or a tab change within 30 s asks nothing again.
    return (await queryClient.fetchQuery({ ...viewerQuery, retry: false })).admin === true;
  } catch {
    return false;
  }
}

// UX only: every admin read and write is checked again by requireAdmin in its server function.
export const Route = createFileRoute("/_authenticated/_admin")({
  beforeLoad: async ({ context }) => {
    if (!(await isAdmin(context.queryClient))) throw redirect({ to: "/account" });
  },
  component: () => <><Outlet /><EveLauncher /></>,
});
