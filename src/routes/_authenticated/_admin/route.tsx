import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { viewerQuery } from "@/features/members/queries";
import { EveLauncher } from "@/features/eve/EveLauncher";
import { MemberFrame } from "@/features/account/MemberFrame";

/** Asks the server about this session only; anything but exactly `true` (including an error) counts as no. */
async function isAdmin(queryClient: QueryClient): Promise<boolean> {
  try {
    // The cached viewer the pages read too, so a hover or a tab change within 30 s asks nothing again. Tried once
    // more on a failure (the defaults), since a failure here sends her to /account; asked even offline, so it fails
    // instead of waiting for the network.
    return (await queryClient.fetchQuery({ ...viewerQuery, networkMode: "always" })).admin === true;
  } catch {
    return false;
  }
}

// UX only: every admin read and write is checked again by requireAdmin in its server function.
export const Route = createFileRoute("/_authenticated/_admin")({
  // While the admin check runs: the ground and the loading line the server drew (MemberFrame on an /admin address).
  pendingComponent: MemberFrame,
  beforeLoad: async ({ context }) => {
    // An admin whose session hasn't passed her second factor lands on its row in Account settings (audit A-23).
    if (!(await isAdmin(context.queryClient))) throw redirect({ to: "/account", hash: "settings" });
  },
  component: () => <><Outlet /><EveLauncher /></>,
});
