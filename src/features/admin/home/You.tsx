// The admin herself on her one page: who she is at its top, and her profile, sign-in and settings under the club
// (ProfileEditor, the same cards a member has on /account). Look: you.css, and twc-profile.css for the cards.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { focusSectionHeading } from "@/app/layout/shell-nav";
import { useAdminBilling } from "@/features/billing/queries";
import { errorMessage } from "@/features/account/helpers";
import { ProfileEditor } from "@/features/account/ProfileEditor";
import { useSettledHash } from "@/features/account/settled-hash";
import { showsLeads, useOwnLeads } from "@/features/leads/queries";
import { profileQuery } from "@/features/members/queries";
import { useNeighborhoods } from "@/features/neighborhoods/queries";
import { Avatar, Flag, LoadError, QueryGate, TextAnchor } from "@/ui";
import { Block } from "./block";

/** The signed-in admin, from her session: `name` until her profile has loaded. */
export type Me = { id: string; name: string; email: string };

/** Her portrait, her name and that she runs the club, with the way down to what is hers. */
export function Hello({ me }: { me: Me }) {
  const own = useQuery(profileQuery(me.id)).data;
  const name = own?.profile.full_name.trim() || me.name || me.email;
  return (
    <div className="ahy">
      <Avatar size="lg" name={name} src={own?.avatarUrl} />
      <div className="ahy__who">
        <p className="ahy__name">{name} <Flag look="solid">Admin</Flag></p>
        <p className="ahy__line">You run the club from here. Your own profile and sign-in are at the end of this page.</p>
      </div>
      <nav aria-label="Yours" className="ahy__links">
        <TextAnchor look="tool" href="#your-profile">Your profile</TextAnchor>
        <TextAnchor look="tool" href="#settings">Sign-in and settings</TextAnchor>
      </nav>
    </div>
  );
}

export function YourProfile({ me }: { me: Me }) {
  const state = useQuery(profileQuery(me.id));
  const { data: hoodList = [] } = useNeighborhoods();
  const own = state.data, approved = own?.profile.status === "approved";
  const leads = showsLeads(useOwnLeads(me.id, approved).own);
  const billing = useAdminBilling(me.id, !!own && !approved);
  useSettledHash(!!own);
  useArrival(!!own);
  return (
    <Block id="your-profile" title="Your profile" note={approved ? "Your membership, and how members see you." : "Who you are on what you post, and how you sign in."}>
      <QueryGate query={state} what="your profile" problem={state.isError ? errorMessage(state.error) : undefined}>
        {(own) => own && (
          <ProfileEditor
            home adminRole userId={me.id} email={me.email} profile={own.profile} avatar={own.avatarUrl} logoUrl={own.logoUrl} coverUrl={own.coverUrl} hoodList={hoodList}
            applied={own.hasApplication === true} appliedAt={own.appliedAt} waitingPhoto={own.waitingPhoto} leads={leads} billing={billing}
          >
            {state.isError && <LoadError message="We couldn’t refresh your profile. What you see may be out of date." error={state.error} onRetry={() => state.refetch()} />}
          </ProfileEditor>
        )}
      </QueryGate>
    </Block>
  );
}

/** Arriving at one of her cards (/admin#settings): it is drawn after the router looked for it, so a keyboard or a screen reader is put on its heading here. */
function useArrival(ready: boolean) {
  React.useEffect(() => {
    const target = ready ? document.getElementById(window.location.hash.slice(1)) : null;
    if (target && (document.activeElement === document.body || document.activeElement === null)) focusSectionHeading(target);
  }, [ready]);
}
