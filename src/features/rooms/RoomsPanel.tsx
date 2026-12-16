// The Rooms page's body: the constellations she may open (Business, Nonprofit and admins), the channels (a column, or one
// list to pick from on a narrow screen) and the room picked. Which room is the caller's to keep.
import { Field, FilterPills, Flag, Select } from "@/ui";
import { channelOf, type ChannelId } from "./channels";
import type { ConId } from "@/features/directory/constellations";
import { JoinRoom } from "./JoinRoom";
import { RoomChat } from "./RoomChat";
import type { Rooms } from "./queries";

export function ConstellationPills({ rooms, onCon }: { rooms: Rooms; onCon: (con: ConId) => void }) {
  if (rooms.cons.length < 2) return null;
  return <FilterPills<ConId | undefined> label="Constellation" size="xs" scrolls className="air-rooms-cons" value={rooms.con?.id} onChange={(id) => id && onCon(id)} options={rooms.cons.map((c) => ({ value: c.id, label: c.name }))} />;
}

export function RoomsPanel({ rooms, channel, onChannel }: { rooms: Rooms & { con: NonNullable<Rooms["con"]> }; channel: ChannelId; onChannel: (channel: ChannelId) => void }) {
  const place = { con: rooms.con.id, channel };
  const key = `${place.con}:${channel}`;
  const open = channelOf(channel);
  return (
    <div className="air-rooms">
      <div className="min-w-0">
        <FilterPills look="list" label="Channels" className="air-rooms-list" value={channel} onChange={onChannel}
          options={rooms.channels.map((c) => ({ value: c.id, label: c.private ? <span className="air-rooms-ch">{c.name}<Flag>Private</Flag></span> : c.name }))} />
        <Field label="Channel" className="air-rooms-pick">
          <Select value={channel} onValueChange={(id) => onChannel(id as ChannelId)}>
            {rooms.channels.map((c) => <option key={c.id} value={c.id}>{c.name}{c.private ? " (private)" : ""}</option>)}
          </Select>
        </Field>
      </div>
      <div className="min-w-0">
        {open.private && !rooms.channels.find((c) => c.id === channel)?.joined
          ? <JoinRoom key={key} place={place} conName={rooms.con.name} channel={open} />
          : <RoomChat key={key} place={place} channel={open} />}
      </div>
    </div>
  );
}
