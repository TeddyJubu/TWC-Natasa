import * as React from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { LoadFailedPage, StatusPage } from "@/app/layout/StatusPages";
import { loaded, loadFailed, loadedData } from "@/app/loader-outcome";
import { ApplicationForm } from "@/features/applications/ApplicationForm";
import { AreaChoice } from "@/features/applications/AreaChoice";
import { JoinSteps } from "@/features/applications/JoinSteps";
import { handoffState } from "@/features/applications/handoff";
import { useSubmitApplication } from "@/features/applications/mutations";
import { AREAS, areaById } from "@/features/applications/schema";
import { GuestSignup, PlanChoice } from "@/features/applications/PlanChoice";
import { isPlan, type PlanId } from "@/features/membership/plans";
import { applicantQuery } from "@/features/applications/queries";
import { CLOSED_TITLE } from "@/features/forms-state/constants";
import { publicFormStateFn } from "@/features/forms-state/fns";
import { FormCopyProvider } from "@/features/form-copy/FormCopy";
import { loadFormCopy } from "@/features/form-copy/queries";
import { paragraphs } from "@/features/forms/schema";

export const Route = createFileRoute("/join")({
  // ?area= skips the area question; an unknown one is dropped, and no area asks it. Not a loader dep: changing area
  // mustn't reload the page, so the form keeps what she has typed.
  // ?plan= (guest, member or business) skips the plan step the same way.
  validateSearch: (raw: Record<string, unknown>): { area?: string; plan?: PlanId } => ({
    area: AREAS.some((a) => a.id === raw.area) ? (raw.area as string) : undefined, // undefined, not left out (A-43)
    plan: isPlan(raw.plan) ? raw.plan : undefined,
  }),
  loader: () => loaded(async () => {
    const [state, copy] = await Promise.all([publicFormStateFn({ data: { kind: "application" } }), loadFormCopy("application")]);
    return { ...state, copy };
  }),
  head: ({ match }) => {
    const where = areaById(match.search.area)?.name ?? "Brooklyn, Queens and Manhattan";
    if (match.search.plan === "guest") return { meta: [
      { title: "Join as a guest — The Women’s Collective" },
      { name: "description", content: "Guests don’t apply: leave your email for The Women’s Collective’s weekly letter and public calendar." },
      { property: "og:title", content: "Join as a guest — The Women’s Collective" },
      { property: "og:description", content: "Guests don’t apply: leave your email for The Women’s Collective’s weekly letter and public calendar." },
      { property: "og:type", content: "website" },
    ] };
    return { meta: [
      { title: "Join The Women’s Collective — Membership application" },
      { name: "description", content: `Apply to The Women’s Collective, a community connecting women across ${where}.` },
      { property: "og:title", content: "Join The Women’s Collective — Membership application" },
      { property: "og:description", content: `Tell us about you, your work, and how you hope to take part in our ${where} community.` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ] };
  },
  component: JoinRoute,
});

/** The page, or the line that says it couldn't load (audit A-44). */
function JoinRoute() {
  return loadFailed(Route.useLoaderData()) ? <LoadFailedPage /> : <JoinPage />;
}

/**
 * Choosing an area or a plan replaces the step she chose it in, on the same page: focus, gone with the card or link she
 * used, goes to the next step's heading (the page's own on the application, which has none).
 */
function useStepFocus(step: string) {
  const previous = React.useRef(step);
  React.useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    if (document.activeElement && document.activeElement !== document.body) return;
    const heading = document.getElementById("plan-title") ?? document.getElementById("area-title") ?? document.querySelector<HTMLElement>("#main h1");
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }, [step]);
}

function JoinPage() {
  const state = loadedData(Route.useLoaderData());
  const t = (text: string) => state.copy?.[text] ?? text;
  const search = Route.useSearch();
  const area = areaById(search.area);
  const plan = search.plan;
  useStepFocus(`${area?.id ?? ""}|${plan ?? ""}`);
  const { mutateAsync: submit } = useSubmitApplication();
  const navigate = useNavigate();
  // Prefill is a convenience: while it loads, or if it fails, the form simply starts empty.
  const { data: applicant } = useQuery(applicantQuery);
  // Guest is no application (Tiers spec §7): its own page, open even while applications are paused.
  if (area && plan === "guest") {
    return (
      <AppPage>
        <AppNav bare />
        <main id="main" tabIndex={-1} className="outline-none">
          <div className="twc-phd twc-phd--join">
            <div className="twc-fhead">
              <span className="twc-eyebrow">Guest · {area.name}</span>
              <h1 className="twc-display">Join as a guest.</h1>
              <p className="twc-lede">Guests don’t apply. Leave your email for the weekly letter and the public calendar.</p>
            </div>
          </div>
          <div className="twc-fbody"><GuestSignup area={area.id} /></div>
        </main>
        <AppFooter bare />
      </AppPage>
    );
  }
  if (state.closed) {
    const [first = "", ...rest] = paragraphs(state.closed);
    return (
      <StatusPage bare script="closed for now" tilt="-rotate-2" title={CLOSED_TITLE.application} intro={first}>
        {rest.map((p, i) => <p key={i} className="max-w-[40ch] text-sb-muted">{p}</p>)}
      </StatusPage>
    );
  }
  return (
    <AppPage>
      <AppNav bare />
      <FormCopyProvider copy={state.copy}>
      <main id="main" tabIndex={-1} className="outline-none">
        <div className="twc-phd twc-phd--join">
          <div className="twc-fhead">
            <span className="twc-eyebrow">{t("Membership application")}</span>
            <h1 className="twc-display">{t("Tell us about your place in the constellation.")}</h1>
            {/* Past the first step she has read the welcome: it makes way for the step itself. */}
            {!area && <p className="twc-lede">{t("Complete this application so we can learn about you, your work, and how you would like to participate in The Women’s Collective.")}</p>}
          </div>
          <div className="twc-fhead__side">
            <p>{t("Seven short sections. Your answers save on this device as you go.")}</p>
            {!area && <p className="twc-fmono">{t("psst — there’s a seat for you")}</p>}
          </div>
        </div>
        <div className="twc-fbody">
          <JoinSteps area={area} plan={plan} />
          {!area ? <AreaChoice plan={plan} /> : !plan ? <PlanChoice area={area.id} /> : plan === "guest" ? null : (
            <ApplicationForm
              area={area}
              plan={plan}
              submit={(application, key) => submit({ application, key })}
              initial={applicant ?? undefined}
              // ponytail: pre-launch an applicant only needs to apply, so no login step; the thank-you is its own page.
              // Her email and name ride in the history entry's state (handoff.ts), never the URL, for the thanks page's login button.
              // A paid plan while payments are on goes on to step 5, saving a card (membership payments slice B3).
              // Signed out, the link goes only to her inbox, and the thanks page says so.
              onSent={(email, answer, name) => {
                const t = answer && "pay" in answer ? new URL(answer.pay, window.location.origin).searchParams.get("t") : null;
                const state = { state: { ...handoffState(email, name), ...(answer && "emailed" in answer ? { payLinkEmailed: true } : {}) } };
                void (t ? navigate({ to: "/join/pay", search: { t }, ...state }) : navigate({ to: "/join/thanks", ...state }));
              }}
            />
          )}
        </div>
      </main>
      </FormCopyProvider>
      <AppFooter bare />
    </AppPage>
  );
}
