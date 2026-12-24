// Admin Mail's queries and mutations (design TWCN-17 §6). Every change asks the list again, since Gmail now holds it.
import * as React from "react";
import { useIsMutating, keepPreviousData, queryOptions, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import {
  changeMailFn, composeMailFn, connectGmailFn, disconnectGmailFn, forwardMailFn, mailOverviewFn, openMailFn, openThreadFn, replyMailFn, replyToInboxFn,
} from "./fns";
import type { MailAction, MailDetail, MailFilter, MailThread, ReplyOutcome } from "./mail.server";

export type {
  ForwardOutcome, MailAction, MailBoxCount, MailDetail, MailFilter, MailOrder, MailOverview, MailSummary, MailThread, MailView, ReplyOutcome,
} from "./mail.server";

export const mailOverviewQuery = (filter: MailFilter) => queryOptions({
  queryKey: ["admin", "mail", filter],
  queryFn: () => mailOverviewFn({ data: filter }),
  placeholderData: keepPreviousData,
  // Gmail changes on its own: asked again every minute (the sync's pace) while the page is shown, every five seconds
  // while the first copy is being fetched.
  refetchInterval: (query) => (query.state.data?.connected && (query.state.data.fetching || !query.state.data.syncedAt) ? 5_000 : 60_000),
});

/** Opening marks it read in Gmail, so an open is asked once per showing and never kept. */
export const openMailQuery = (id: string) => queryOptions({
  queryKey: ["admin", "mail", "open", id],
  queryFn: () => openMailFn({ data: { id } }),
  gcTime: 0,
  staleTime: Infinity,
});

/** A conversation opened: like a message, asked once per showing (opening marks it read) and never kept. */
export const mailThreadQuery = (id: string) => queryOptions({
  queryKey: ["admin", "mail", "open", "thread", id],
  queryFn: () => openThreadFn({ data: { id } }),
  gcTime: 0,
  staleTime: Infinity,
});

/** What an action leaves a message showing, set on an open message or conversation without asking again. */
const flagsAfter = (action: MailAction): Partial<MailDetail> => ({
  read: { unread: false }, unread: { unread: true }, archive: { inbox: false }, inbox: { inbox: true }, star: { starred: true }, unstar: { starred: false },
  trash: { trash: true }, untrash: { trash: false }, spam: { spam: true, inbox: false }, notspam: { spam: false, inbox: true },
} satisfies Record<MailAction, Partial<MailDetail>>)[action];

/** The lists asked again; an open message is not (asking would mark it read again), its flags are set here instead. */
const useRefresh = () => {
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: ["admin", "mail"], predicate: (q) => q.queryKey[2] !== "open" }),
    qc.invalidateQueries({ queryKey: ["admin", "actions"] }),
  ]);
};

export const useChangeMail = () => {
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (data: { id: string; action: MailAction; thread?: boolean }) => changeMailFn({ data }),
    onSuccess: (_, { id, action, thread }) => {
      qc.setQueryData<MailDetail>(openMailQuery(id).queryKey, (d) => d && { ...d, ...flagsAfter(action) });
      qc.setQueriesData<MailThread>({ queryKey: ["admin", "mail", "open", "thread"] }, (t) => t?.messages.some((m) => m.id === id)
        ? { ...t, messages: t.messages.map((m) => (thread || m.id === id ? { ...m, ...flagsAfter(action) } : m)) }
        : t);
      return refresh();
    },
  });
};

// A send is tried at once even offline (`networkMode: "always"`): it fails with the app's offline sentence instead of
// waiting, paused, behind a Sending… that nothing can close, and going out later from a draft that was kept.
const sending = { networkMode: "always" } as const;

/**
 * A reply in a conversation. `sending` is by conversation, not by box, as the Inbox's is (`useReplyToInbox`): one left and
 * opened again while its reply goes still says so, so it can't be sent twice; then `sent` or `problem` says how it went.
 */
export const useReplyMail = (thread: string) => {
  const refresh = useRefresh();
  const mutationKey = ["mail-reply", thread];
  const reply = useMutation({ ...sending, mutationKey, gcTime: Infinity, mutationFn: (data: { id: string; text: string; all?: boolean }) => replyMailFn({ data }), onSuccess: refresh });
  const last = useMutationState({ filters: { mutationKey }, select: (m) => m.state }).at(-1);
  const going = useIsMutating({ mutationKey }) > 0;
  // This box saw it going, so it says it went; one opened later doesn't.
  const [saw, setSaw] = React.useState(going);
  if (going && !saw) setSaw(true);
  return { reply, sending: going, problem: last?.status === "error" ? last.error : null, sent: reply.data ?? (saw && last?.status === "success" ? (last.data as ReplyOutcome) : undefined) };
};

/** A new message from one of the club's addresses; it shows in Sent once Gmail's copy is in. */
export const useComposeMail = () => {
  const refresh = useRefresh();
  return useMutation({ ...sending, mutationFn: (data: { from?: string; to: string; cc?: string; subject: string; text: string }) => composeMailFn({ data }), onSuccess: refresh });
};

export const useForwardMail = () => {
  const refresh = useRefresh();
  return useMutation({ ...sending, mutationFn: (data: { id: string; to: string; cc?: string; text: string }) => forwardMailFn({ data }), onSuccess: refresh });
};

/**
 * A reply from the Inbox shows on its row (Replied … by …), and in Gmail's Sent. `sending` is by message, not by box: a
 * row taken away by a search and brought back while its reply goes still says so, so the reply can't be sent twice; one
 * that failed meanwhile says why (`problem`) when its row is back.
 */
export const useReplyToInbox = (id: string, onSent: () => void) => {
  const qc = useQueryClient();
  const mutationKey = ["inbox-reply", id];
  const reply = useMutation({
    mutationKey, gcTime: Infinity, // kept as long as her unsent words are (InboxReply's drafts)
    mutationFn: (data: { id: string; text: string }) => replyToInboxFn({ data }),
    onSuccess: () => {
      onSent();
      return Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "inbox"] }),
        qc.invalidateQueries({ queryKey: ["admin", "mail"], predicate: (q) => q.queryKey[2] !== "open" }),
        qc.invalidateQueries({ queryKey: ["admin", "actions"] }),
      ]);
    },
  });
  const last = useMutationState({ filters: { mutationKey }, select: (m) => m.state }).at(-1);
  return { reply, sending: useIsMutating({ mutationKey }) > 0, problem: last?.status === "error" ? last.error : null };
};

/** Connect Gmail: the page goes to Google's consent and comes back to /admin/mail. */
export const useConnectGmail = () => useMutation({
  mutationFn: () => connectGmailFn(),
  onSuccess: ({ url }) => window.location.assign(url),
});

export const useDisconnectGmail = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => disconnectGmailFn(), onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ["admin", "mail"] }), qc.invalidateQueries({ queryKey: ["admin", "home"] })]) });
};
