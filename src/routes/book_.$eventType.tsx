import { createFileRoute, notFound } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { NOT_FOUND_TITLE } from "@/app/seo";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { loadedOrUnavailable, loadFailed } from "@/app/loader-outcome";
import { BookingFlow } from "@/features/cal/booking-ui";
import { businessParam } from "@/features/cal/event-state";
import { calEventTypeQuery } from "@/features/cal/queries";
import type { PublicEventType } from "@/features/cal/types";
import { ErrorBanner } from "@/features/cal/ui";
import { BackLink, Loading } from "@/ui";

type Search = { business?: string };

export const Route = createFileRoute("/book_/$eventType")({
  validateSearch: (raw: Record<string, unknown>): Search =>
    ({ business: businessParam(raw.business) }),
  loaderDeps: ({ search }) => ({ business: search.business }),
  // Cal down: the page says so and offers a retry, and the server answers 503 (audit A-32).
  loader: async ({ context, params, deps }): Promise<PublicEventType | null> => {
    const type = await loadedOrUnavailable(async () => {
      try {
        return await context.queryClient.ensureQueryData(calEventTypeQuery(params.eventType, deps.business));
      } catch (error) {
        if (/wasn.t found/i.test((error as Error).message ?? "")) throw notFound();
        throw error;
      }
    });
    return loadFailed(type) ? null : type;
  },
  // Undefined: nothing by that address. Null: the calendar is down.
  head: ({ loaderData }) => ({ meta: [{ title: loaderData === undefined ? NOT_FOUND_TITLE : `${loaderData?.title ?? "Book a time"} — The Women’s Collective` }] }),
  component: BookTypePage,
});

function BookTypePage() {
  const { eventType } = Route.useParams();
  const { business } = Route.useSearch();
  const loaded = Route.useLoaderData();
  const query = useQuery({ ...calEventTypeQuery(eventType, business), initialData: loaded ?? undefined });
  const type = query.data;
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <div className="px-(--twc-gut) py-1.5">
          <BackLink to="/book" look="caps">Everything to book</BackLink>
        </div>
        <section className="twc-phd">
          <div className="min-w-0">
            <p className="twc-eyebrow">Appointments</p>
            <h1 className="twc-display break-words">{type?.title ?? "Book a time"}</h1>
            {type?.description && <p className="twc-lede whitespace-pre-line">{type.description}</p>}
          </div>
        </section>
        <div className="twc-sec">
          {type ? <BookingFlow type={type} business={business} />
            : query.isError || loaded === null ? <ErrorBanner message="We couldn’t load this appointment right now." onRetry={() => query.refetch()} />
            : <Loading>Loading the appointment…</Loading>}
        </div>
      </main>
      <AppFooter />
    </AppPage>
  );
}
