// Club mail reads and writes for /admin/mail and the Inbox's Reply by email.
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { mailOverviewFn, openMailFn, replyMailFn, replyToInboxFn } from "./fns";
import type { MailFilter } from "./mail.server";
export type { MailDetail, MailOverview, MailSummary } from "./mail.server";

/** The chosen mailbox's newest messages; never kept for a page that is not looking (no stale mail after a reply). */
export const mailOverviewQuery = (filter: MailFilter) => queryOptions({
  queryKey: ["admin", "mail", filter],
  queryFn: () => mailOverviewFn({ data: filter }),
  placeholderData: keepPreviousData,
  gcTime: 0,
});

/** One message opened (it is marked read in Mailflare); asked again only when opened again. */
export const openMailQuery = (data: MailFilter & { id: string }) => queryOptions({
  queryKey: ["admin", "mail", "open", data],
  queryFn: () => openMailFn({ data }),
  gcTime: 0,
  staleTime: Infinity,
});

export const useReplyMail = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: MailFilter & { id: string; text: string }) => replyMailFn({ data }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "mail"] }),
  });
};

/** A reply from the Inbox shows on its row (Replied … by …), and lands in the mailbox's Sent. */
export const useReplyToInbox = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { id: string; text: string; mailbox?: string }) => replyToInboxFn({ data }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ["admin", "inbox"] }), qc.invalidateQueries({ queryKey: ["admin", "mail"] }), qc.invalidateQueries({ queryKey: ["admin", "actions"] })]),
  });
};
