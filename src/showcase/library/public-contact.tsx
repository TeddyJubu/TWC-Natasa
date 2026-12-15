import * as React from "react";
import { ContactForm } from "@/features/contact/ContactForm";
import { PartnershipForm } from "@/features/contact/PartnershipForm";
import type { Interest } from "@/features/contact/partnership";
import { refuses, sendsSlowly } from "@/showcase/public-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Partnership({ send }: { send: () => Promise<void> }) {
  const [interest, setInterest] = React.useState<Interest | null>(null);
  return <PartnershipForm interest={interest} onInterest={setInterest} send={send} />;
}

const entry: Entry = {
  id: "public-contact", name: "Contact and partnership forms", group: "Public sections", source: "src/features/contact/ContactForm.tsx",
  use: "/contact and /partnerships. Send with nothing filled in to see each answer's line and the focus on the first; fill it in to see the busy button and the thank-you, or the refusal.",
  render: () => (
    <>
      <Stage title="/contact: sends" className="block"><State name="fill it in and send" className="w-full max-w-[720px]"><ContactForm send={sendsSlowly} /></State></Stage>
      <Stage title="/contact: refused" className="block"><State name="fill it in: the server says no" className="w-full max-w-[720px]"><ContactForm send={refuses} seat="Ambassador, North Brooklyn" /></State></Stage>
      <Stage title="/partnerships" className="block"><State name="choose an interest" className="w-full max-w-[720px]"><Partnership send={sendsSlowly} /></State></Stage>
    </>
  ),
};
export default entry;
