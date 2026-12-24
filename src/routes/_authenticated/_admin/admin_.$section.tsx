import * as React from "react";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { cn } from "@/index";
import { NOT_FOUND_TITLE } from "@/app/seo";
import { AppPage } from "@/app/layout/AppLayout";
import { AppShell, AreaTabs, TopBar } from "@/app/layout/AppShell";
import { areaOf, isAdminSection, sectionItem, type AdminSection } from "@/app/layout/shell-nav";
import {
  ActivityPanel, AdminSearch, ApplicationsPanel, BookingsPanel, InboxPanel, MemberReviewsPanel, MembersPanel,
  NeighborhoodsPanel, NewsletterPanel, SpotlightPanel,
} from "@/features/admin/panels";
import { PhotosPanel } from "@/features/admin/PhotosPanel";
import { AppointmentsPanel, GatheringsPanel } from "@/features/cal/admin-ui";
import { WeeklyQuestionPanel } from "@/features/weekly/AdminWeekly";
import { HighlightsPanel } from "@/features/highlights/AdminHighlights";
import { GuestWaiverPanel } from "@/features/guest-invites/AdminGuestWaiver";
import { ZoomHostsPanel } from "@/features/zoom/AdminZooms";
import { MailPanel } from "@/features/mail/MailPanel";
import { AutomationsPanel } from "@/features/automations/AutomationsPanel";
import { adminCountsQuery } from "@/features/admin/queries";

/**
 * Each admin section's page: its one-line purpose, its card, and a search box for the cards that filter by one. `wide`
 * gives the card the whole column instead of the reading width, and shows the purpose from lg only: below it the card
 * says it itself (Mail's panes, whose list must start on a phone's first screen; its Mailboxes drawer has the words).
 */
const PAGES: Record<AdminSection, { intro: string; Panel: React.ComponentType<{ query?: string; message?: string }>; search?: boolean; hint?: string; wide?: boolean }> = {
  inbox: { intro: "Contact messages, partnership inquiries, event ideas and offers to host. Archive one once it’s answered.", Panel: InboxPanel, search: true },
  mail: { intro: "The club’s mail from Gmail, in step with it both ways: read, answer, archive. Only mail to or from the club’s addresses shows here.", Panel: MailPanel, wide: true },
  automations: { intro: "Emails that send themselves: a welcome when a member is approved, a reminder when she says she’s going. Click a card to change its steps, switch it on or see who is in it.", Panel: AutomationsPanel },
  applications: { intro: "Everyone who has asked to join. Approve or decline, add notes, and download the list.", Panel: ApplicationsPanel, search: true },
  reviews: { intro: "Members’ answers to their review links. Apply what they ask on their profile, then mark it handled.", Panel: MemberReviewsPanel },
  bookings: { intro: "Headshot sessions members have asked for. Confirm or decline each one.", Panel: BookingsPanel },
  members: { intro: "Every member profile: approve or decline, fix a neighborhood, send a review or Spotlight link.", Panel: MembersPanel, search: true },
  photos: { intro: "Members’ portraits: add several at once, or change one person’s.", Panel: PhotosPanel },
  newsletter: { intro: "Who is on the newsletter list. Read-only here; Beehiiv holds the list itself.", Panel: NewsletterPanel, search: true },
  spotlight: { intro: "Answers to the weekly Spotlight, sent and imported.", Panel: SpotlightPanel },
  highlights: { intro: "Monday Highlights: pick a member with a full star for each Monday and copy her facts. Nothing is sent from here.", Panel: HighlightsPanel },
  question: { intro: "The weekly Lexicon question: set one for this week or a later Monday, and see how many answered.", Panel: WeeklyQuestionPanel },
  guests: { intro: "The waiver a member’s invited guest accepts. While it is empty, Bring a guest is off and shows nowhere.", Panel: GuestWaiverPanel },
  events: { intro: "The calendar, kept in Cal: add an event, change or cancel it, and see who’s coming.", Panel: GatheringsPanel },
  appointments: { intro: "Bookable appointments in Cal: who has booked, and the types people can book.", Panel: AppointmentsPanel },
  zoom: { intro: "Members who asked to host one of the club’s Zooms. Confirm or decline each one; members see the confirmed ones on the Zoom calendar.", Panel: ZoomHostsPanel },
  neighborhoods: { intro: "The neighborhoods members choose from, with their colours and logos.", Panel: NeighborhoodsPanel },
  activity: { intro: "Everything admins and the site have recorded, newest first: decisions, notes, tiers, cohorts, removals and more. It can’t be edited.", Panel: ActivityPanel, search: true, hint: "A name or anything the line says" },
};

/** `?q=` opens a section with its search filled in (Home's finder); `?message=` opens that message on the Mail page. */
type Search = { q?: string; message?: string };

// `admin_` un-nests it from /admin's page while keeping the `_admin` guard; /admin/forms is a static route, so it wins.
export const Route = createFileRoute("/_authenticated/_admin/admin_/$section")({
  validateSearch: (raw: Record<string, unknown>): Search => ({
    q: typeof raw.q === "string" && raw.q.trim() && raw.q.length <= 200 ? raw.q : undefined,
    message: typeof raw.message === "string" && /^[\w-]{1,64}$/.test(raw.message) ? raw.message : undefined,
  }),
  beforeLoad: async ({ params, context }) => {
    if (!isAdminSection(params.section)) throw notFound();
    // Mail exists only while admin Mail (Gmail) is set up (the counts say so); off, its address is a 404 like any other.
    if (params.section === "mail") {
      const counts = await context.queryClient.fetchQuery(adminCountsQuery).catch(() => undefined);
      if (!counts?.mail) throw notFound();
    }
  },
  head: ({ params }) => ({
    meta: [
      { title: isAdminSection(params.section) ? `${sectionItem(params.section).label} — Admin — The Women’s Collective` : NOT_FOUND_TITLE },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SectionPage,
});

function SectionPage() {
  const { user } = Route.useRouteContext();
  const section = Route.useParams().section as AdminSection;
  const { intro, Panel, search, hint, wide } = PAGES[section];
  const { q, message } = Route.useSearch();
  const start = search && q ? q : "";
  const [query, setQuery] = React.useState(start);
  // The router keeps this page mounted from one section to the next: start each one with its address's search, or none.
  React.useEffect(() => { setQuery(start); }, [section, start]);
  return (
    <AppPage trail={false}>
      <AppShell page={`/admin/${section}`} who={{ name: user.name || user.email }}>
        <main id="main" tabIndex={-1} className="outline-none">
          <TopBar title={areaOf(`/admin/${section}`)?.label ?? sectionItem(section).label} heading wide={wide} />
          <div className={cn("flex flex-col gap-6 px-5 pt-5 pb-14 sm:px-8 sm:pt-8", !wide && "max-w-250")}>
            <AreaTabs page={`/admin/${section}`} />
            <p className={cn("text-[15px] text-app-muted max-lg:text-pretty", wide && "max-lg:hidden")}>{intro}</p>
            {search && <AdminSearch value={query} onChange={setQuery} label={`Search ${sectionItem(section).label.toLowerCase()}`} hint={hint} />}
            <Panel key={section} query={query} message={section === "mail" ? message : undefined} />
          </div>
        </main>
      </AppShell>
    </AppPage>
  );
}
