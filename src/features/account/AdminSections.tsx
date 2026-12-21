// For an admin with no Membership card: the membership she still pays for.
import { Section, TextAnchor, TextLink } from "@/ui";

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
