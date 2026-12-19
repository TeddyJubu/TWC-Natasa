// /membership for a member or an admin: the member frame round the same page, whose cards then speak to her (`mine`, for
// Arches). Her plan comes from the server's own answers, who is looking and her profile, never from the address.
// Loaded only for her (member-page.ts).
import type * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import type { Mine } from "@/app/canvas/Arches";
import { AirShell } from "@/features/account/AirShell";
import { billingQuery } from "@/features/billing/queries";
import type { ProfileData, Viewer } from "@/features/members/queries";
import { benefitsOf } from "./plans";

export default function MemberMembership({ me, viewer, own, children }: {
  me: { id: string; name: string; email: string }; viewer: Viewer; own?: ProfileData | null; children: (mine?: Mine) => React.ReactNode;
}) {
  const profile = own?.profile.status === "approved" ? own.profile : undefined;
  const billing = useQuery({ ...billingQuery(me.id), ...(profile ? {} : { enabled: false }) });
  // An admin without a member's profile has no plan of her own: she sees the cards as everyone does.
  const mine: Mine | undefined = profile && {
    plan: benefitsOf(profile.tier),
    // Business online only where her billing page really offers it; a failed read falls back to writing to us, which always works.
    online: billing.isPending ? undefined : billing.data?.upgrade != null,
    billing: billing.data?.enabled === true,
    standing: !viewer.admin,
  };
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
