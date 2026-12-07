// Her billing page's actions (membership payments slice B5). Each refreshes the page's data from the server, which
// stored Stripe's answer; nothing here holds a tier or a price.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { billingPortalFn, cancelMembershipFn, keepMembershipFn, upgradeToBusinessFn } from "./fns";

export function useBillingAction() {
  const qc = useQueryClient();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["billing"] }), qc.invalidateQueries({ queryKey: ["profile"] }), qc.invalidateQueries({ queryKey: ["entitlements"] })]);
  return {
    cancel: useMutation({ mutationFn: () => cancelMembershipFn(), onSuccess: refresh }),
    keep: useMutation({ mutationFn: () => keepMembershipFn(), onSuccess: refresh }),
    upgrade: useMutation({ mutationFn: () => upgradeToBusinessFn(), onSuccess: refresh }),
    // Stripe's portal is a top-level navigation, which the page's CSP doesn't govern.
    portal: useMutation({ mutationFn: () => billingPortalFn(), onSuccess: ({ url }) => window.location.assign(url) }),
  };
}
