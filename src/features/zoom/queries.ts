// The Zoom calendar's reads and changes. Every change reads both lists again, refused or not (a refusal usually means
// the page was behind), and the admin sidebar's counts with them (by key: a member's page loads no admin code).
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { Refusal } from "@/app/refusal";
import { adminZoomHostsFn, askToHostFn, decideZoomHostFn, myZoomsFn, withdrawZoomFn, zoomCalendarFn, type ZoomAsk, type ZoomDecision } from "./fns";
import type { AdminZoomHost, MyStandingZoom, ZoomMonth } from "./zoom";

/** A plan without the calendar: the server's words for it, and only her own standing requests, which she can still withdraw. */
export type LockedZooms = { locked: string; mine: MyStandingZoom[] };

/** What members see, or the lock; hers is marked in it, so it is kept by who is looking. */
export const zoomCalendarQuery = (userId: string) => queryOptions({
  queryKey: ["zoom", "calendar", userId],
  queryFn: async (): Promise<ZoomMonth[] | LockedZooms> => {
    try {
      return await zoomCalendarFn();
    } catch (error) {
      if (!(error instanceof Refusal) || error.code !== "TIER_LOCKED") throw error;
      return { locked: error.message, mine: await myZoomsFn() };
    }
  },
});

export const adminZoomHostsQuery = queryOptions({
  queryKey: ["zoom", "admin"],
  queryFn: (): Promise<AdminZoomHost[]> => adminZoomHostsFn(),
});

function useZoomChange<I>(fn: (input: I) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Awaited, so the button stays busy until the page shows what it did.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["zoom"] }), qc.invalidateQueries({ queryKey: ["admin", "counts"] })]),
  });
}

export const useAskToHost = () => useZoomChange((input: ZoomAsk) => askToHostFn({ data: input }));
export const useWithdrawZoom = () => useZoomChange((input: { id: string }) => withdrawZoomFn({ data: input }));
export const useDecideZoomHost = () => useZoomChange((input: ZoomDecision) => decideZoomHostFn({ data: input }));
