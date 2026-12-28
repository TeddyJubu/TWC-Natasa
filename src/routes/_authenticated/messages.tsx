// Private messages between two members (docs/agents/messages.md): one frame, the page itself is MessagesPage's, drawn from
// `@/ui` and given the site's seam (`siteMessages`). The server decides who may write to whom and when messages exist at
// all; this route only words it. Off (MESSAGES_URL and MESSAGES_SECRET unset) it is the not-found page: the viewer read
// says neither that she may use messages nor that her plan lacks them. `?c=` is a conversation's id and `?to=` a member's
// catalogue number to begin one with (a profile's Send a message).
import { createFileRoute, notFound } from "@tanstack/react-router";
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AirShell } from "@/features/account/AirShell";
import { DeclinedSlot } from "@/features/account/shared";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { LockedWording } from "@/features/membership/LockedWording";
import { MessagesPage } from "@/features/messages/MessagesPage";
import { keys } from "@/features/messages/messages-controller";
import { messagesUnreadQuery } from "@/features/messages/queries";
import { siteMessages } from "@/features/messages/site-client";
import type { Conversation } from "@/features/messages/wire";
import { LoadError, Loading, Notice } from "@/ui";

type Search = { c?: string; to?: number };
/** A conversation's id as the service writes one (letters, digits, dashes), and a catalogue number: a whole number from 1; anything else is undefined, never kept (A-43). */
const conversation = (v: unknown): string | undefined => (typeof v === "string" && /^[A-Za-z0-9-]{1,64}$/.test(v) ? v : undefined);
const catalogueNumber = (v: unknown): number | undefined => {
  const n = typeof v === "string" && /^[1-9]\d{0,8}$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1 && n <= 999_999_999 ? n : undefined;
};

export const Route = createFileRoute("/_authenticated/messages")({
  validateSearch: (raw: Record<string, unknown>): Search => ({ c: conversation(raw.c), to: catalogueNumber(raw.to) }), // undefined, not left out (A-43)
  // Off, or no account that could ever use it: the not-found page, as for any address that isn't one. A viewer read that
  // fails is not "off": the page says so itself, with Try again.
  beforeLoad: async ({ context }) => {
    let viewer;
    try {
      viewer = await context.queryClient.fetchQuery({ ...viewerQuery, networkMode: "always" });
    } catch {
      return;
    }
    if (!viewer?.messages && !viewer?.locked?.directMessages) throw notFound();
  },
  head: () => ({
    meta: [
      { title: "Messages — The Women’s Collective" },
      { name: "description", content: "Private messages with other members." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: MessagesRoute,
});

function MessagesRoute() {
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const locked = viewer.data?.locked?.directMessages;
  // The nav's count follows her own list while this page is open: read here, it goes at once, not at its next minute.
  const qc = useQueryClient();
  const list = useQuery<Conversation[]>({ queryKey: keys.list, enabled: false }).data;
  const unread = list?.filter((x) => x.unread > 0).length;
  React.useEffect(() => { if (unread !== undefined) qc.setQueryData(messagesUnreadQuery.queryKey, unread); }, [qc, unread]);
  const open = (id: string | null) => void navigate({ search: { c: id ?? undefined, to: undefined }, replace: true, resetScroll: false });

  return (
    <AppPage trail={false}>
      <AirShell
        page="/messages" waiting={viewer.isPending} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
        avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          {viewer.isError && !viewer.data ? (
            <section className="air-sec"><LoadError message="We couldn’t load your messages right now." error={viewer.error} onRetry={() => viewer.refetch()} /></section>
          ) : viewer.isPending ? (
            <section className="air-sec"><Loading>Loading your messages…</Loading></section>
          ) : locked ? (
            <section className="air-sec"><Notice icon="lock" className="text-sm"><p><LockedWording text={locked} /></p></Notice></section>
          ) : viewer.data.declined ? (
            <section className="air-sec"><DeclinedSlot /></section>
          ) : (
            <MessagesPage site={siteMessages} open={search.c} to={search.to} onOpen={open} />
          )}
        </main>
      </AirShell>
    </AppPage>
  );
}
