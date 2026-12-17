// What needs an admin's decision right now: the Home page's cards read the four lists; the sidebar's badges read only
// their counts, from one server function (audit A-44), so a page that shows none of the lists downloads none of them.
import { useQuery } from "@tanstack/react-query";
import type { AdminSection } from "@/app/layout/shell-nav";
import { adminReviewsQuery } from "@/features/member-links/queries";
import { adminApplicationsQuery, adminBookingsQuery, adminCountsQuery, adminInboxQuery } from "./queries";
import { isWaiting } from "./format";

export function useWaiting() {
  const inbox = useQuery(adminInboxQuery);
  const applications = useQuery(adminApplicationsQuery);
  const reviews = useQuery(adminReviewsQuery);
  const bookings = useQuery(adminBookingsQuery);
  // Home shows no more of the Zoom requests than how many wait, which the sidebar's counts already say.
  const zoom = useQuery(adminCountsQuery);
  // null until a list has loaded, so "not known yet" never reads as "nothing waiting".
  const counts: Partial<Record<AdminSection, number | null>> = {
    inbox: inbox.data?.filter((m) => m.status === "new").length ?? null,
    // An application closed as a duplicate is still `pending` on file, but waits on nobody.
    applications: applications.data?.filter(isWaiting).length ?? null,
    reviews: reviews.data?.length ?? null,
    bookings: bookings.data?.filter((b) => b.status === "requested").length ?? null,
    zoom: zoom.data?.zoom ?? null,
  };
  return { inbox, applications, reviews, bookings, zoom, counts };
}

/** Admin Mail is set up: its tab and Reply by email show only then. */
export const useMailOn = (): boolean => useQuery(adminCountsQuery).data?.mail === true;

/** Whether approving sends no welcome email for now, as the server says (WELCOME_EMAIL=off). */
export const useWelcomePaused = (): boolean => useQuery(adminCountsQuery).data?.welcomePaused === true;

/** The sidebar's badges: null until the counts have loaded, so "not known yet" never reads as "nothing waiting". */
export function useWaitingCounts(): Partial<Record<AdminSection, number | null>> {
  const counts = useQuery(adminCountsQuery).data;
  return { inbox: counts?.inbox ?? null, applications: counts?.applications ?? null, reviews: counts?.reviews ?? null, bookings: counts?.bookings ?? null, zoom: counts?.zoom ?? null };
}
