import { MemberIdCard, type IdFacts } from "@/features/account/MemberIdCard";
import portrait from "@/showcase/assets/member-elena.jpg";
import { Stage, type Entry } from "@/showcase/library-kit";

const waiting: IdFacts = {
  name: "Elena Marsh", avatar: portrait, profession: "Architect & Interior Designer", neighborhood: "Greenpoint",
  status: "pending", applied: true, catalogueNumber: null, memberSince: null, appliedAt: "2026-12-16T15:04:00.000Z",
};

const entry: Entry = {
  id: "account-member-card", name: "Membership card", group: "Members", source: "src/features/account/MemberIdCard.tsx",
  use: "Her own membership card in /account's Membership section, one calm card: the club's mark, her portrait, her name and where she stands. Her application, Under review with its date, while she waits; her card, with her member number, once she is welcomed in. A fact she hasn't set is dropped.",
  render: () => (
    <>
      <Stage title="Waiting, then welcomed in" on="app" className="grid items-start gap-8 md:grid-cols-2">
        <MemberIdCard facts={waiting} />
        <MemberIdCard facts={{ ...waiting, status: "approved", catalogueNumber: 12, memberSince: "2026-12-17T14:00:00.000Z" }} />
      </Stage>
      <Stage title="Without a portrait; no application yet" on="app" className="grid items-start gap-8 md:grid-cols-2">
        <MemberIdCard facts={{ name: "Dana Ruiz", profession: "Ceramicist", neighborhood: "Astoria", status: "approved", applied: true, catalogueNumber: 44, memberSince: "2025-06-02T14:00:00.000Z" }} />
        <MemberIdCard facts={{ name: "June Park", profession: "", neighborhood: "", status: "pending", applied: false, catalogueNumber: null, memberSince: null }} />
      </Stage>
      <Stage title="A long name, on a phone" on="app" className="max-w-[340px]">
        <MemberIdCard facts={{ ...waiting, name: "Maria-Alexandra Konstantinopoulou-Featherstonehaugh", status: "approved", catalogueNumber: 31, memberSince: "2026-12-17T14:00:00.000Z" }} />
      </Stage>
    </>
  ),
};
export default entry;
