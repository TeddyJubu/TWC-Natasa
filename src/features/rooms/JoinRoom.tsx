// A Private channel before she joins it: its name and what joining means. The server sends nothing else about it, so there
// is nothing here to say who or how many are inside.
import { askConfirm } from "@/app/layout/confirm";
import { errorMessage } from "@/features/account/helpers";
import { Button, Flag, FormAlert, Heading } from "@/ui";
import type { Channel } from "./channels";
import type { RoomRef } from "./fns";
import { useJoinRoom } from "./mutations";

export function JoinRoom({ place, conName, channel, onJoin }: { place: RoomRef; conName: string; channel: Channel; onJoin?: () => void }) {
  const join = useJoinRoom(place);
  async function ask() {
    if (await askConfirm(`Join ${channel.name}? The other women in this room will see your name when you write here or show yourself as online. Nobody is told that you joined.`, "Join this room")) { onJoin?.(); join.mutate(); }
  }
  return (
    <div className="air-chat air-chat--closed">
      <header className="air-chat-h"><Heading level={2} size="sm">{channel.name}</Heading><Flag>Private</Flag></header>
      <p>Only women in {conName} who have joined this room can read it or see who is in it. That goes for our admins too.</p>
      <p>Whether you have joined is shown nowhere else on the site, and you can leave whenever you like.</p>
      <Button size="compact" className="justify-self-start" busy={join.isPending} busyLabel="Joining…" onClick={ask}>Join this room</Button>
      {join.isError && <FormAlert>{errorMessage(join.error)}</FormAlert>}
    </div>
  );
}
