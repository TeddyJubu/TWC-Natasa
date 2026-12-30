// Email automations on the client: the admin's list, one automation, its runs and the builder's pickers, and every
// write (requireAdmin on the server, automations.server.ts). The answers are typed by types.ts, the contract.
import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Refusal } from "@/app/refusal";
import type { ArtKey } from "./art";
import {
  automationOptionsFn, automationRunsFn, createAutomationFn, deleteAutomationFn, duplicateAutomationFn, enrollMembersFn, getAutomationFn,
  listAutomationsFn, memberChoicesFn, saveAutomationFn, previewAutomationEmailFn, sendTestEmailFn, setAutomationStatusFn, stopRunFn,
} from "./fns";
import type { Graph } from "./graph";
import type { Automation, AutomationOptions, AutomationSummary, MemberChoice, RunsPage } from "./types";

const LIST = ["admin", "automations"] as const;

/** Every automation, newest change first, with its counts. */
export const automationsQuery = queryOptions({ queryKey: LIST, queryFn: () => listAutomationsFn() as Promise<AutomationSummary[]> });

/** One automation with its graph and what keeps it from being switched on. */
export const automationQuery = (id: string) =>
  queryOptions({ queryKey: [...LIST, id], queryFn: () => getAutomationFn({ data: { id } }) as Promise<Automation> });

/** What the builder's pickers offer: the neighborhoods a condition can name. */
export const automationOptionsQuery = queryOptions({ queryKey: ["admin", "automation-options"], queryFn: () => automationOptionsFn() as Promise<AutomationOptions> });

/** One page (from 1) of an automation's runs, newest first. */
export const automationRunsQuery = (id: string, page: number) =>
  queryOptions({ queryKey: ["admin", "automation-runs", id, page], queryFn: () => automationRunsFn({ data: { id, page } }) as Promise<RunsPage> });

/** Approved members whose name matches `q` (2+ letters), for adding to a manual automation. */
export const memberChoicesQuery = (q: string) =>
  queryOptions({ queryKey: ["admin", "automation-members", q], queryFn: () => memberChoicesFn({ data: { q } }) as Promise<MemberChoice[]>, ...(q.trim().length >= 2 ? {} : { enabled: false }) });

/** The id a create or a duplicate answers, whether as `{ id }` or the id itself. */
export const idOf = (answer: unknown): string => (typeof answer === "string" ? answer : String((answer as { id?: unknown } | null)?.id ?? ""));
/** How many runs an enrol started, whether as a number or `{ started }`. */
export const startedOf = (answer: unknown): number =>
  typeof answer === "number" ? answer : Number((answer as { started?: unknown; count?: unknown } | null)?.started ?? (answer as { count?: unknown } | null)?.count ?? 0);

/** After a write: the list, Home's count of them, and this automation when it is named. */
function useRefresh() {
  const qc = useQueryClient();
  return (id?: string) => Promise.all([
    qc.invalidateQueries({ queryKey: LIST, exact: true }),
    qc.invalidateQueries({ queryKey: ["admin", "home"] }),
    id ? qc.invalidateQueries({ queryKey: [...LIST, id] }) : undefined,
  ]);
}

export function useCreateAutomation() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (data: { name: string; graph: Graph }) => idOf(await createAutomationFn({ data })),
    onSuccess: () => refresh(),
  });
}

export function useSaveAutomation() {
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    // `version`: the saved version the draft was written over; the server refuses (409) when another save came first.
    mutationFn: (data: { id: string; name: string; graph: Graph; version: number; was: Automation["status"] }) => saveAutomationFn({ data }) as Promise<Automation>,
    onSuccess: (saved, { id }) => {
      if (saved && typeof saved === "object") qc.setQueryData([...LIST, id], saved);
      return refresh();
    },
    // Changed or switched on elsewhere: read again behind the refusal, so the page says how it stands; the draft stays.
    onError: (error, { id }) => { if (error instanceof Refusal && error.status === 409) void refresh(id); },
  });
}

export function useSetAutomationStatus() {
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (data: { id: string; on: boolean; version?: number }) => setAutomationStatusFn({ data }) as Promise<Automation>,
    onSuccess: (saved, { id }) => {
      if (saved && typeof saved === "object") qc.setQueryData([...LIST, id], saved);
      return refresh(id);
    },
  });
}

export function useDuplicateAutomation() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (id: string) => idOf(await duplicateAutomationFn({ data: { id } })),
    onSuccess: () => refresh(),
  });
}

export function useDeleteAutomation() {
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => deleteAutomationFn({ data: { id } }),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: [...LIST, id], exact: true });
      return refresh();
    },
  });
}

export function useStopRun(automationId: string) {
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (runId: string) => stopRunFn({ data: { runId } }),
    // A refusal too: the run may have finished, or been stopped, since the list was drawn.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["admin", "automation-runs", automationId] }), refresh(automationId)]),
  });
}

export function useEnrollMembers(automationId: string) {
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (memberIds: string[]) => startedOf(await enrollMembersFn({ data: { id: automationId, memberIds } })),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ["admin", "automation-runs", automationId] }), refresh(automationId)]),
  });
}

/** Sends one email as drawn to the admin herself. */
export const useSendTestEmail = () => useMutation({ mutationFn: (data: { subject: string; body: string; art?: ArtKey }) => sendTestEmailFn({ data }) });

/** The email as drawn in the mail's own layout, for the builder's preview; the old picture stays up while the next one is asked for. */
export const useEmailLayout = (email: { subject: string; body: string; art?: ArtKey; hood?: string }) =>
  useQuery({
    queryKey: ["admin", "automation-email-layout", email],
    queryFn: () => previewAutomationEmailFn({ data: email }) as Promise<{ html: string }>,
    placeholderData: keepPreviousData, staleTime: 5 * 60_000, retry: false,
  });
