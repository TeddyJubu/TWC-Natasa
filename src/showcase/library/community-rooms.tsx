// The chat rooms (/rooms) with fictional members (src/showcase/community-fixtures.ts): the channels, the dots and the chat,
// and a Private room's door. Sending, joining and deleting stop at Seeded, so each shows its busy state, then the refusal.
import * as React from "react";
import type { ChannelId } from "@/features/rooms/channels";
import type { Rooms } from "@/features/rooms/queries";
import { ConstellationPills, RoomsPanel } from "@/features/rooms/RoomsPanel";
import { RoomDots } from "@/features/rooms/RoomDots";
import { chatRoom, chatRooms } from "@/showcase/community-fixtures";
import { lexMember } from "@/showcase/lexicon-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const talk = (["general", "food", "moms"] as const).map((channel) => [["room", "wq", channel], channel === "food" ? chatRoom.quiet : chatRoom.busy] as const);
// The directory's cards the dots open: one stand-in card under each name.
const cards = [["lexicon", "directory"], chatRoom.busy.people.flatMap((p) => ("slug" in p && p.slug ? [{ ...lexMember, key: p.slug, slug: p.slug, name: p.name }] : []))] as const;
const crowd = (n: number) => [...chatRoom.busy.people, ...Array.from({ length: n }, (_, i) => ({ name: `${["Maya", "Alexandra", "Jo", "Daniela", "Tamar"][i % 5]} Example`, online: i % 4 === 0 }))];
function Demo({ rooms, start }: { rooms: Rooms & { con: NonNullable<Rooms["con"]> }; start: ChannelId }) {
  const [channel, setChannel] = React.useState(start);
  return <Seeded data={[...talk, cards]}><ConstellationPills rooms={rooms} onCon={() => {}} /><RoomsPanel rooms={rooms} channel={channel} onChannel={setChannel} /></Seeded>;
}
const wide = "w-full items-stretch";

const entry: Entry = {
  id: "chat-rooms", name: "Chat rooms", group: "Members", source: "src/features/rooms/RoomsPanel.tsx",
  use: "The body of /rooms: the channels of a constellation, who is here now, and the chat. The channels stand over the room below 1101px. A dot opens her card.",
  render: () => (
    <>
      <Stage title="A room" on="app" className="flex-col">
        <State name="a Member, in General chat" className={wide}><Demo rooms={chatRooms.member} start="general" /></State>
        <State name="Business: five constellations, a quiet room" className={wide}><Demo rooms={chatRooms.business} start="food" /></State>
      </Stage>
      <Stage title="A private room" on="app" className="flex-col">
        <State name="before she joins" className={wide}><Demo rooms={chatRooms.member} start="moms" /></State>
        <State name="joined: Leave this room" className={wide}><Demo rooms={chatRooms.inMoms} start="moms" /></State>
      </Stage>
      <Stage title="The dots" on="app" className="flex-col">
        <State name="hers, online and not" className={wide}><Seeded data={[cards]}><RoomDots people={chatRoom.busy.people} more={0} online={3} /></Seeded></State>
        <State name="a full field: what doesn’t fit is a number" className={wide}><Seeded data={[cards]}><RoomDots people={crowd(41)} more={9} online={14} /></Seeded></State>
        <State name="nobody online" className={wide}><Seeded data={[cards]}><RoomDots people={[{ name: "Ada Example", online: false, me: true }]} more={0} online={0} /></Seeded></State>
      </Stage>
    </>
  ),
};
export default entry;
