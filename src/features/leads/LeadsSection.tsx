// Her Business extras on /account (SYE-78): the messages members sent through her profile's lead form, each marked read
// or unread and deleted, and her profile stats. A tier without the lead form keeps the messages already sent.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EmptySlot, Letter } from "@/app/layout/app-ui";
import { linkClass, secondaryButton } from "@/app/layout/app-classes";
import { askConfirm } from "@/app/layout/confirm";
import { errorMessage } from "@/features/account/helpers";
import { ownLeadsQuery, useDeleteLead, useMarkLead } from "./queries";
import { ProfileStats } from "./ProfileStats";

const when = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

export function LeadsSection({ userId, approved, no }: { userId: string; approved: boolean; no: number }) {
  const state = useQuery({ ...ownLeadsQuery(userId), enabled: approved });
  const mark = useMarkLead(userId);
  const remove = useDeleteLead(userId);
  const own = approved ? state.data : undefined;
  // Only a Business member's, or one who still has messages from when she was: nothing for anyone else, locked or not.
  if (!own || (!own.open && own.leads.length === 0)) return null;
  return (
    <Letter id="leads" no={no} title="Messages and profile stats" subtitle="What members send through the lead form on your profile, and how often they visit it.">
      {(
        <div className="grid gap-5">
          {own.open && <ProfileStats userId={userId} />}
          {own.leads.length === 0 ? (
            <EmptySlot icon="users"><p>No messages yet. When a member writes to you from your profile, it waits here, and you get an email.</p></EmptySlot>
          ) : (
            <ul className="grid gap-3">
              {own.leads.map((l) => (
                <li key={l.id} className="grid gap-2 border-t border-ink/15 pt-3">
                  <p className="text-sm text-app-muted">
                    {!l.read && <b className="text-ink">New · </b>}
                    {l.from.slug ? <Link to="/members/$slug" params={{ slug: l.from.slug }} className={linkClass}>{l.from.name}</Link> : l.from.name}
                    {" · "}{when(l.at)}
                  </p>
                  <p className="whitespace-pre-line">{l.message}</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={secondaryButton} disabled={mark.isPending}
                      aria-label={`${l.read ? "Mark unread" : "Mark read"}: the message from ${l.from.name}`} onClick={() => mark.mutate({ id: l.id, read: !l.read })}>
                      {l.read ? "Mark unread" : "Mark read"}
                    </button>
                    <button type="button" className={secondaryButton} disabled={remove.isPending} aria-label={`Delete: the message from ${l.from.name}`}
                      onClick={() => void askConfirm(`Delete the message from ${l.from.name}? It can’t be undone.`, "Delete message", true).then((yes) => { if (yes) remove.mutate(l.id); })}>
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {(mark.isError || remove.isError) && <p role="alert" className="text-sm text-danger">{errorMessage(mark.error ?? remove.error)}</p>}
        </div>
      )}
    </Letter>
  );
}
