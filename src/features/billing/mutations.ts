// Her billing page's actions (membership payments slice B5). Each refreshes the page's data from the server, which
// stored Stripe's answer, after a refusal too (another tab may have changed it first); nothing here holds a tier or a price.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { viewerQuery } from "@/features/members/queries";
import { billingPortalFn, cancelMembershipFn, choosePlanFn, keepMembershipFn, upgradeToBusinessFn } from "./fns";

export function useBillingAction() {
  const qc = useQueryClient();
  // The viewer too: the header names her tier and offers Upgrade by it.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["billing"] }), qc.invalidateQueries({ queryKey: ["profile"] }), qc.invalidateQueries({ queryKey: ["entitlements"] }), qc.invalidateQueries({ queryKey: viewerQuery.queryKey })]);
  return {
    cancel: useMutation({ mutationFn: () => cancelMembershipFn(), onSettled: refresh }),
    keep: useMutation({ mutationFn: () => keepMembershipFn(), onSettled: refresh }),
    upgrade: useMutation({ mutationFn: () => upgradeToBusinessFn(), onSettled: refresh }),
    choose: useMutation({ mutationFn: (plan: string) => choosePlanFn({ data: { plan } }), onSuccess: ({ url }) => window.location.assign(url) }),
    // Stripe's portal is a top-level navigation, which the page's CSP doesn't govern.
    portal: useMutation({ mutationFn: () => billingPortalFn(), onSuccess: ({ url }) => window.location.assign(url) }),
  };
}
