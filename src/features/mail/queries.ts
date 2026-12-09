// Admin Mail's queries and mutations (design TWCN-17 §6). Every change asks the list again, since Gmail now holds it.
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { changeMailFn, connectGmailFn, disconnectGmailFn, mailOverviewFn, openMailFn, replyMailFn, replyToInboxFn } from "./fns";
import type { MailAction, MailDetail, MailFilter } from "./mail.server";

export type { MailDetail, MailOverview, MailSummary, MailView, ReplyOutcome } from "./mail.server";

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
    mutationFn: (data: { id: string; action: MailAction }) => changeMailFn({ data }),
    onSuccess: (_, { id, action }) => {
      qc.setQueryData<MailDetail>(openMailQuery(id).queryKey, (d) => d && {
        ...d,
        ...(action === "archive" || action === "inbox" ? { inbox: action === "inbox" } : { unread: action === "unread" }),
      });
      return refresh();
    },
  });
};

export const useReplyMail = () => {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (data: { id: string; text: string }) => replyMailFn({ data }), onSuccess: refresh });
};

/** A reply from the Inbox shows on its row (Replied … by …), and in Gmail's Sent. */
export const useReplyToInbox = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { id: string; text: string }) => replyToInboxFn({ data }),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["admin", "inbox"] }),
      qc.invalidateQueries({ queryKey: ["admin", "mail"], predicate: (q) => q.queryKey[2] !== "open" }),
      qc.invalidateQueries({ queryKey: ["admin", "actions"] }),
    ]),
  });
};

/** Connect Gmail: the page goes to Google's consent and comes back to /admin/mail. */
export const useConnectGmail = () => useMutation({
  mutationFn: () => connectGmailFn(),
  onSuccess: ({ url }) => window.location.assign(url),
});

export const useDisconnectGmail = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => disconnectGmailFn(), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "mail"] }) });
};
