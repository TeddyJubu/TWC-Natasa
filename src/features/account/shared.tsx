// Account-only pieces; the shared kit is src/app/layout/app-ui.tsx (DESIGN.md "Internal tools").
import * as React from "react";
import { Empty, Row, Section, TextLink } from "@/ui";

/** What a declined account reads where members' things would be: the plain answer, no promise, and who to ask. */
export function DeclinedSlot() {
  return (
    <Empty icon="shield-check" title="This part is for members" action={<TextLink look="tool" to="/contact">Have a question? Contact us</TextLink>}>
      Your application wasn’t approved, so it stays closed on your account. Thank you for wanting to be part of the collective.
    </Empty>
  );
}

/** The one way to apply from a locked slot: plain /join, as every join link is (AGENTS.md). */
export const ApplyLink = () => <TextLink look="tool" to="/join">Haven’t applied yet? Start your application</TextLink>;

/**
 * What an admin with no membership reads where members' things would be while her session hasn't passed two-step sign-in
 * (`viewer.secondFactor`): she has nothing to apply for, only a step to take, in Account settings. Proven, she reads the page.
 */
export function AdminProofSlot({ state }: { state: "set-up" | "sign-in-again" }) {
  return (
    <Empty icon="shield-check" title="One step before this opens" action={<TextLink look="tool" to="/account" hash="settings">Go to Account settings</TextLink>}>
      {state === "set-up" ? "Your admin account opens members’ pages once two-step sign-in is on." : "Your admin account opens members’ pages after a sign-in with your password and the code we email you."}
    </Empty>
  );
}

/**
 * A part that waits on approval (DESIGN.md "Locked features"): its own line, "{Feature} unlocks once you’re welcomed
 * in." (`welcomedInWording`, or `lockedWording("none", …)` where the feature has one), then a fact as its own line when
 * there is one. The /join link shows only to someone who hasn't applied; a pending applicant already has, and a
 * declined one gets DeclinedSlot.
 */
export function Locked({ applied, declined, line, children }: { applied: boolean; declined: boolean; line: string; children?: React.ReactNode }) {
  if (declined) return <DeclinedSlot />;
  return (
    <Empty icon="shield-check" title={line} action={!applied && <ApplyLink />}>
      {children}
    </Empty>
  );
}

/**
 * What membership opens on /account, one line each, in the order the cards stand once she's in. `id` is the card's own,
 * so the account menu's link to it (#weekly, #events…) lands on its line while the card isn't drawn.
 */
const UNLOCKS: readonly { id: string; name: string; line: string }[] = [
  { id: "weekly", name: "This week’s question", line: "A new question every Monday. Your answer shows on your profile and in the feed." },
  { id: "events", name: "Events", line: "Save your seat at what’s coming up." },
  { id: "calendar-feed", name: "Members’ calendar", line: "Our events in your own calendar app." },
  { id: "market", name: "Your market", line: "Things to sell, swap or give away, and offers just for members." },
  { id: "headshot", name: "Headshot session", line: "Ask for a date for your portrait, professionally done." },
  { id: "guestbook", name: "Guestbook", line: "Notes other members leave on your page, shown once you approve them." },
  { id: "introductions", name: "Introductions", line: "Neighbors from your constellation, introduced to you." },
];

/**
 * Before approval, one panel in place of the seven members' cards (owner's decision, 2026-12-16: "one panel"): what
 * each one is, on hairline rows, and a single way to apply when she has no application. A pending applicant reads that
 * her application is being reviewed instead, the fact her Membership card already states.
 */
export function UnlocksPanel({ applied }: { applied: boolean }) {
  // Arriving at a card's link (#headshot from the account menu or a Membership benefit): the shell scrolls to its row,
  // and, as it does for a card's own h2, a reader lands on its heading unless something already has focus.
  React.useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!UNLOCKS.some((u) => u.id === id)) return;
    const heading = document.getElementById(id)?.querySelector<HTMLElement>("h3");
    if (!heading || (document.activeElement && document.activeElement !== document.body)) return;
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }, []);
  return (
    <Section
      id="unlocks" rows title="Unlocks once you’re welcomed in"
      subtitle={applied ? "Your application is being reviewed. These open on your page the day you’re welcomed in." : "Membership opens these on your page."}
    >
      {UNLOCKS.map((u) => <Row key={u.id} id={u.id} heading label={u.name}>{u.line}</Row>)}
      {!applied && <p className="pt-4"><ApplyLink /></p>}
    </Section>
  );
}
