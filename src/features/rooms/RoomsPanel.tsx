// The Rooms page's body: the constellations she may open (Business, Nonprofit and admins), the channels (a column, over the
// room on a narrow screen) and the room picked. Which room is the caller's to keep.
import * as React from "react";
import { FilterPills, Flag } from "@/ui";
import { channelOf, type ChannelId } from "./channels";
import type { ConId } from "@/features/directory/constellations";
import { JoinRoom } from "./JoinRoom";
import { RoomChat } from "./RoomChat";
import { chatPlace, type Rooms } from "./queries";

export function ConstellationPills({ rooms, onCon }: { rooms: Rooms; onCon: (con: ConId) => void }) {
  if (rooms.cons.length < 2) return null;
  return <FilterPills<ConId | undefined> label="Constellation" size="xs" scrolls className="air-rooms-cons" value={rooms.con?.id} onChange={(id) => id && onCon(id)} options={rooms.cons.map((c) => ({ value: c.id, label: c.name }))} />;
}

export function RoomsPanel({ rooms, channel, onChannel }: { rooms: Rooms & { con: NonNullable<Rooms["con"]> }; channel: ChannelId; onChannel: (channel: ChannelId) => void }) {
  const place = { con: rooms.con.id, channel };
  const key = `${place.con}:${channel}`;
  const open = channelOf(channel);
  const room = React.useRef<HTMLDivElement>(null);
  // Under eleven rows on a narrow screen, the room she picked is below the fold: it comes to her.
  function pick(id: ChannelId) {
    onChannel(id);
    if (!window.matchMedia?.("(max-width: 1100px)").matches) return;
    const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    room.current?.scrollIntoView?.({ block: "start", behavior: quiet ? "auto" : "smooth" });
  }
  return (
    <div className="air-rooms">
      <FilterPills look="list" label="Channels" className="air-rooms-list" value={channel} onChange={pick}
        options={rooms.channels.map((c) => ({ value: c.id, label: c.private ? <span className="air-rooms-ch">{c.name}<Flag>Private</Flag></span> : c.name }))} />
      <div ref={room} className="air-rooms-body">
        {!chatPlace(rooms, channel)
          ? <JoinRoom key={key} place={place} conName={rooms.con.name} channel={open} />
          : <RoomChat key={key} place={place} channel={open} />}
      </div>
    </div>
  );
}
