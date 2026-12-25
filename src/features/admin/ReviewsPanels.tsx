// /admin/reviews and /admin/spotlight: members' answers to their personal review and Spotlight links. Nothing here
// changes a profile or publishes anything.
import { useQuery } from "@tanstack/react-query";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Card, MailTo } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { Button, Disclosure, QueryGate } from "@/ui";
import { adminReviewsQuery, adminSpotlightsQuery, useMarkReviewDone, type AdminReview, type AdminSpotlight } from "@/features/member-links/queries";
import { reviewEntries } from "@/features/member-links/schema";
import { spotlightEntries } from "@/features/member-links/spotlight";
import { formatDate } from "./format";
import { AnswerList, Empty, Item, MutationError } from "./kit";
import { meta } from "./kit-shared";

export function MemberReviewsPanel() {
  const reviews = useQuery(adminReviewsQuery);
  const list = reviews.data ?? [];
  // A review handled takes its button with it: focus goes to the next one, else the page (MEM-1).
  const land = useFocusLanding();
  const leaving = (i: number) => {
    const next = (list[i + 1] ?? list[i - 1])?.id;
    land(() => (next && document.getElementById(`review-${next}`)) || document.getElementById("main"));
  };
  return (
    <Card id="reviews" title="Member reviews" subtitle={reviews.data ? `${list.length} waiting · answers from personal review links` : "Answers from personal review links"}>
      <QueryGate query={reviews} what="member reviews" rows={3}>
        {list.length === 0 ? <Empty>Nothing waiting.</Empty> : list.map((r, i) => <ReviewRow key={r.id} review={r} onLeaving={() => leaving(i)} />)}
      </QueryGate>
    </Card>
  );
}

/** Nothing here changes her profile: a person applies corrections and removals by hand (OPS-020, OPS-089). */
export function ReviewRow({ review: r, onLeaving }: { review: AdminReview; onLeaving?: () => void }) {
  const done = useMarkReviewDone();
  const name = r.full_name || "Unnamed member";
  const entries = reviewEntries(r.answers);
  const email = typeof r.answers.email === "string" ? r.answers.email : "";
  return (
    <Item
      headingId={`review-${r.id}`} title={name} status={String(r.answers.membership ?? "review")}
      details={<p className={cn(meta, "break-words")}>{email && <><MailTo email={email} /> · </>}Sent {formatDate(r.created_at)}</p>}
    >
      <Disclosure label={`Answers (${entries.length})`}><AnswerList entries={entries} /></Disclosure>
      <MutationError mutation={done} />
      <div>
        <Button variant="outline" size="compact" aria-label={`Mark the review from ${name} as handled`} busy={done.isPending}
          onClick={() => { onLeaving?.(); done.mutate(r.id); }}>
          Mark handled
        </Button>
      </div>
    </Item>
  );
}

/** CRM-037 / CRM-097: every Weekly Spotlight answer, sent through a link or imported from the old sheet. Nothing is published from here. */
export function SpotlightPanel() {
  const spotlights = useQuery(adminSpotlightsQuery);
  const list = spotlights.data ?? [];
  return (
    <Card id="spotlight" title="Spotlight answers" subtitle={spotlights.data ? `${list.length} ${list.length === 1 ? "answer" : "answers"} · from personal Spotlight links and the old sheet` : "Answers from personal Spotlight links"}>
      <QueryGate query={spotlights} what="Spotlight answers" rows={3}>
        {list.length === 0 ? <Empty>No Spotlight answers yet.</Empty> : list.map((s) => <SpotlightRow key={s.id} spotlight={s} />)}
      </QueryGate>
    </Card>
  );
}

function SpotlightRow({ spotlight: s }: { spotlight: AdminSpotlight }) {
  const entries = spotlightEntries(s.answers);
  const about = [s.business, s.neighborhood].filter(Boolean).join(" · ");
  return (
    <Item
      headingId={`spotlight-${s.id}`} title={s.full_name} status={s.imported ? "imported" : "sent"}
      details={<p className={cn(meta, "break-words")}>{s.email && <><MailTo email={s.email} /> · </>}{about && `${about} · `}{s.imported ? "Added" : "Sent"} {formatDate(s.created_at)}</p>}
    >
      <Disclosure label={`Answers (${entries.length})`}><AnswerList entries={entries} /></Disclosure>
    </Item>
  );
}
