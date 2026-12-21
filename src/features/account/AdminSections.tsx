// What /account adds for an account with the admin role (owner's request, 2026-12-19: one My profile for everyone): the
// way to the admin pages and to Eve, and, for an admin with no Membership card, the membership she still pays for.
import { Notice, Section, TextAnchor, TextLink } from "@/ui";
import { EveBarButton, EveLauncher } from "@/features/eve/EveLauncher";

/**
 * The first thing on the page of an account that runs the club and holds no membership (owner's ask, Notion: "make it clear
 * that this is an ADMIN page and how it is different from any other member"): who she is signed in as, and what that
 * account is not. Each claim is true of what /account draws for her (`adminOnly`, account.tsx): the flag is hers by the
 * admin role, no membership means no member card (`MemberCard` is a member's), no number (a catalogue number is given at
 * approval and the page shows one only to an approved member) and no place in the directory (it lists approved members who
 * turned it on, `LISTED` in members.server.ts). A member never sees it. Its title is a paragraph, not a heading: the page's
 * `h1` is her name, below it, and route focus lands there.
 */
export function AdminBanner({ className }: { className?: string }) {
  return (
    <Notice icon="shield-check" title="You’re signed in as the club admin" className={className}>
      <p>This account runs the club. It has no membership, so it has no member card or number and isn’t in the directory. That’s how it differs from a member’s page.</p>
    </Notice>
  );
}

/**
 * "Admin", just before Account settings, only once her session has passed two-step sign-in. From lg Eve floats at the
 * corner, as on the admin pages; below lg, where nothing floats over the page's controls, her button is here. It
 * chooses what she sees: /admin's guard and every admin server function check again.
 */
export function AdminSection() {
  return (
    <Section id="admin" title="Admin" subtitle="The club’s tools, for admins only">
      <div className="air-rule max-w-3xl">
        <div className="air-mrow">
          <span className="air-lbl">Admin pages</span>
          <TextLink look="tool" to="/admin">Open the admin pages</TextLink>
        </div>
        <div className="air-mrow">
          <span className="air-lbl">Eve, your admin assistant</span>
          <span className="max-lg:hidden">In the corner of this page</span>
          <span className="lg:hidden"><EveBarButton className="air-eve-row" /></span>
        </div>
      </div>
      <EveLauncher />
    </Section>
  );
}

/** A member made an admin, or one whose membership ended, keeps the subscription she had: the way to her payments stays. */
export function MembershipBilling({ payLink }: { payLink: string | null }) {
  return (
    <Section id="billing" title="Membership billing" subtitle="The membership you pay for">
      <div className="air-rule max-w-3xl">
        <div className="air-mrow">
          <span className="air-lbl">Billing</span>
          <span className="flex flex-wrap justify-end gap-x-4 gap-y-2">
            {payLink && <TextAnchor look="tool" href={payLink}>Finish your payment details</TextAnchor>}
            <TextLink look="tool" to="/account/billing">Payments and membership</TextLink>
          </span>
        </div>
      </div>
    </Section>
  );
}
