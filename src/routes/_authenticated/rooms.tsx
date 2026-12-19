// The members' chat Rooms (DESIGN.md "Rooms"; docs/agents/lexicon.md): the prototype's rooms() — who's here now, her
// constellation's channels and the room she is in. The server decides who reads, writes and joins; this page only words it.
// `?channel=` names open channels alone: a Private one is kept on the page, never in an address.
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import type { Refusal } from "@/app/refusal";
import { AirShell } from "@/features/account/AirShell";
import { errorMessage } from "@/features/account/helpers";
import { AdminProofSlot, DeclinedSlot } from "@/features/account/shared";
import type { ConId } from "@/features/directory/constellations";
import { profileQuery, proofNeeded, viewerQuery } from "@/features/members/queries";
import { LockedWording } from "@/features/membership/LockedWording";
import { isCon, isOpenChannel, isPrivate, type ChannelId } from "@/features/rooms/channels";
import { useHeartbeat, useSetOnline } from "@/features/rooms/mutations";
import { chatPlace, roomKey, roomsQuery } from "@/features/rooms/queries";
import { ConstellationPills, RoomsPanel } from "@/features/rooms/RoomsPanel";
import { Empty, FormAlert, LoadError, Loading, Notice, QueryGate, TextLink, Toggle } from "@/ui";

type Search = { con?: ConId; channel?: ChannelId };
export const Route = createFileRoute("/_authenticated/rooms")({
  validateSearch: (raw: Record<string, unknown>): Search => ({
    con: isCon(raw.con) ? raw.con : undefined, channel: isOpenChannel(raw.channel) ? raw.channel : undefined, // undefined, not left out (A-43)
  }),
  head: () => ({
    meta: [
      { title: "Rooms — The Women’s Collective" },
      { name: "description", content: "Your constellation’s chat rooms: who is here now, and what they are talking about." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RoomsPage,
});

function RoomsPage() {
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const locked = viewer.data?.locked?.directory;
  const member = (viewer.data?.member === true || viewer.data?.admin === true) && !locked;
  const proof = proofNeeded(viewer.data);
  // The constellation she is leaving stays until the next one is in, so the pill she pressed keeps its place and the focus.
  const rooms = useQuery({ ...roomsQuery(search.con ?? null), enabled: member, placeholderData: keepPreviousData });
  const [closed, setClosed] = React.useState<ChannelId | null>(null);
  const con = rooms.data?.con ?? null;
  const channel = closed ?? search.channel ?? "general";
  // The open room's chat, read here only to know when it has come (RoomChat asks for it): until then the footer waits
  // under its placeholder, which is shorter than the chat (AirShell's `waiting`).
  const place = rooms.data ? chatPlace(rooms.data, channel) : null;
  const chat = useQuery({ queryKey: place ? roomKey(place) : ["room", null, null], enabled: false });
  useHeartbeat(con?.id, member && rooms.data?.online === true);

  const go = (next: Search) => void navigate({ search: { con: search.con, channel: search.channel, ...next }, replace: true, resetScroll: false });
  const pick = (channel: ChannelId) => {
    setClosed(isPrivate(channel) ? channel : null);
    if (!isPrivate(channel)) go({ channel });
  };
  const elsewhere = (rooms.error as Refusal | null)?.code === "TIER_LOCKED";

  return (
    <AppPage trail={false}>
      <AirShell
        page="/rooms" waiting={viewer.isPending || (member && (rooms.isPending || (place !== null && chat.isPending)))} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
        avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd air-feed-phd">
            <div>
              <span className="twc-eyebrow">Rooms{con && ` · ${con.name}`}</span>
              <h1>Who’s <i>here</i> now</h1>
              <p className="twc-lede">Filled dots are online. Online status is opt-in.</p>
            </div>
            {con && rooms.data && <OnlineSwitch con={con.id} online={rooms.data.online} />}
          </section>

          <section className="air-sec">
            {viewer.isError ? (
              <LoadError message="We couldn’t load the rooms right now." onRetry={() => viewer.refetch()} />
            ) : viewer.isPending ? (
              <Loading>Loading the rooms…</Loading>
            ) : !member ? (
              proof ? <AdminProofSlot state={proof} /> : locked ? <Notice icon="lock" className="text-sm"><p><LockedWording text={locked} /></p></Notice>
                : viewer.data.declined ? <DeclinedSlot /> : (
                  <Empty icon="shield-check" title="Unlocks once you’re welcomed in"
                    action={own && !own.hasApplication && <TextLink to="/join">Haven’t applied yet? Start your application</TextLink>}>
                    Members talk with their constellation here.
                  </Empty>
                )
            ) : elsewhere ? (
              <Notice icon="lock" className="text-sm" action={<TextLink to="/rooms" className="twc-hit">Go to your own rooms</TextLink>}><p><LockedWording text={errorMessage(rooms.error)} /></p></Notice>
            ) : (
              <QueryGate query={rooms} what="the rooms" rows={6}>
                {(data) => (
                  <>
                    <ConstellationPills rooms={data} onCon={(next) => go({ con: next })} />
                    {data.con ? <RoomsPanel rooms={{ ...data, con: data.con }} channel={channel} onChannel={pick} /> : data.cons.length > 0 ? (
                      <Empty title="Pick a constellation">Each one has its own rooms. Choose your neighborhood on <TextLink to="/account" hash="where">your profile</TextLink> and yours opens first.</Empty>
                    ) : data.neighborhood ? (
                      <Empty title="No rooms where you are yet">The rooms are in our five constellations, and {data.neighborhood} isn’t in one of them yet.</Empty>
                    ) : (
                      <Empty title="Choose your neighborhood first" action={<TextLink to="/account" hash="where">Choose your neighborhood</TextLink>}>
                        Each constellation has its own rooms, and your neighborhood on your profile says which is yours.
                      </Empty>
                    )}
                  </>
                )}
              </QueryGate>
            )}
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}

/** Off until she turns it on; off again, she is gone from every room at once. */
function OnlineSwitch({ con, online }: { con: ConId; online: boolean }) {
  const set = useSetOnline(con);
  return (
    <div className="air-rooms-online">
      <Toggle compact label="Show me as online" checked={online} busy={set.isPending} onCheckedChange={(on) => set.mutate(on)} />
      {set.isError && <FormAlert>{errorMessage(set.error)}</FormAlert>}
    </div>
  );
}
