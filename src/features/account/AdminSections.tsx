// What /account adds for an account with the admin role (owner's request, 2026-12-19: one My profile for everyone): the
// way to the admin pages and to Eve, and, for an admin with no Membership card, the membership she still pays for.
import { Section, TextAnchor, TextLink } from "@/ui";
import { EveBarButton, EveLauncher } from "@/features/eve/EveLauncher";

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
