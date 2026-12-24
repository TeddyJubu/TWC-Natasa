// /membership for a member or an admin: the member frame round the same page, whose cards then speak to her (`mine`, for
// Arches). Her plan comes from the server's own answers, who is looking and her profile, never from the address.
// Loaded only for her (member-page.ts).
import type * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import type { Mine } from "@/app/canvas/Arches";
import { AirShell } from "@/features/account/AirShell";
import type { BillingView } from "@/features/billing/billing-view";
import { billingQuery } from "@/features/billing/queries";
import type { ProfileData, Viewer } from "@/features/members/queries";
import { benefitsOf, type AppliedPlan } from "./plans";

/** The plans her billing page has a button for: the move to Business, the ones she can choose there, and the one she
 *  applied for that waits on her card (`payLink`: `choices` then leaves out exactly that one). */
function offered(b: BillingView | undefined): AppliedPlan[] {
  if (!b) return [];
  const choices = b.choices.map((c) => c.plan);
  return (["member", "business"] as const).filter((plan) =>
    choices.includes(plan) || (b.payLink !== null && choices.length > 0) || (plan === "business" && b.upgrade !== null));
}

export default function MemberMembership({ me, viewer, own, children }: {
  me: { id: string; name: string; email: string }; viewer: Viewer; own?: ProfileData | null; children: (mine?: Mine) => React.ReactNode;
}) {
  const profile = own?.profile.status === "approved" ? own.profile : undefined;
  const billing = useQuery({ ...billingQuery(me.id), ...(profile ? {} : { enabled: false }) });
  const admin = viewer.admin === true;
  // An admin without a member's profile has no plan of her own, so none is marked and no card offers her a bigger one.
  const mine: Mine | undefined = profile || admin ? {
    plan: profile && benefitsOf(profile.tier),
    // Online only where her billing page really offers it; a failed read falls back to writing to us, which always works.
    online: billing.isPending ? undefined : offered(billing.data),
    billing: billing.data?.enabled === true,
  } : undefined;
  return (
    <AppPage trail={false}>
      <AirShell
        page="/membership" admin={viewer.admin} name={own?.profile.full_name || me.name || me.email} avatar={own?.avatarUrl}
        catalogueNumber={profile?.catalogue_number ?? null}
      >
        <main id="main" tabIndex={-1} className="outline-none">{children(mine)}</main>
      </AirShell>
    </AppPage>
  );
}
