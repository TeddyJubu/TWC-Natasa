// Account-only pieces; the shared kit is src/app/layout/app-ui.tsx (DESIGN.md "Internal tools").
import { Empty, TextLink } from "@/ui";

/** What a declined account reads where members' things would be: the plain answer, no promise, and who to ask. */
export function DeclinedSlot() {
  return (
    <Empty icon="shield-check" title="This part is for members" action={<TextLink look="tool" to="/contact">Have a question? Contact us</TextLink>}>
      Your application wasn’t approved, so it stays closed on your account. Thank you for wanting to be part of the collective.
    </Empty>
  );
}

/**
 * Card body before approval: gatherings, headshots and introductions open once she is welcomed in. The /join link
 * shows only to someone who hasn't applied; a pending applicant already has, and a declined one gets DeclinedSlot.
 */
export function Locked({ applied, declined }: { applied: boolean; declined: boolean }) {
  if (declined) return <DeclinedSlot />;
  return (
    <Empty
      icon="shield-check" title="Unlocks once you’re welcomed in"
      action={!applied && <TextLink look="tool" to="/join">Haven’t applied yet? Start your application</TextLink>}
    >
      Members see events, headshot booking, and personal introductions here.
    </Empty>
  );
}
