import type * as React from "react";
import { NeedsScript } from "@/app/layout/NeedsScript";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { BookingConfirmation, ManageBooking } from "@/features/cal/booking-ui";
import { businessParam } from "@/features/cal/event-state";
import { calBookingQuery } from "@/features/cal/queries";
import { ErrorBanner } from "@/features/cal/ui";
import { ButtonLink, Loading } from "@/ui";

type Search = { seat?: string; confirmed?: 1; moved?: 1; business?: string };

// A private link: rendered only in the browser, so no booking is ever in server HTML or a cache.
export const Route = createFileRoute("/booking/$uid")({
  ssr: false,
  validateSearch: (raw: Record<string, unknown>): Search => ({
    seat: typeof raw.seat === "string" && /^[\w-]{1,64}$/.test(raw.seat) ? raw.seat : undefined,
    confirmed: raw.confirmed === 1 || raw.confirmed === "1" ? 1 : undefined,
    moved: raw.moved === 1 || raw.moved === "1" ? 1 : undefined,
    business: businessParam(raw.business),
  }),
  head: () => ({ meta: [{ title: "Your booking — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: BookingPage,
  // All the server draws of it: what it is, and what to do without JavaScript.
  pendingComponent: () => <Frame><Loading className="air-wait">Loading your booking…</Loading><NeedsScript /></Frame>,
});

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="min-w-0">
            <p className="twc-eyebrow">Appointments</p>
            <h1 className="twc-display">Your booking</h1>
          </div>
        </section>
        <div className="twc-sec flex max-w-[56rem] flex-col gap-6">{children}</div>
      </main>
      <AppFooter />
    </AppPage>
  );
}

function BookingPage() {
  const { uid } = Route.useParams();
  const { seat, confirmed, moved, business } = Route.useSearch();
  const query = useQuery(calBookingQuery(uid, seat, business));
  // A seat she gave up in a group session is gone from Cal at once: the page keeps saying it was cancelled.
  const cancelled = query.data?.status === "cancelled";
  const missing = !cancelled && query.isError && /wasn.t found/i.test(query.error.message);
  return (
    <Frame>
          {missing ? (
            <div className="flex flex-col items-start gap-3">
              <p>We couldn’t find this booking. The link may be incomplete, or the booking may have been moved or cancelled.</p>
              <ButtonLink variant="outline" size="caps" to="/book">Book a time</ButtonLink>
            </div>
          ) : query.isError && !cancelled ? <ErrorBanner message="We couldn’t load your booking right now." onRetry={() => query.refetch()} />
            : !query.data ? <Loading>Loading your booking…</Loading>
            : (
              <>
                {confirmed && <BookingConfirmation booking={query.data} />}
                <ManageBooking key={`${query.data.uid}:${query.data.seatUid ?? ""}`} booking={query.data} business={business} moved={moved === 1} onChanged={() => void query.refetch()} />
              </>
            )}
    </Frame>
  );
}
