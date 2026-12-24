import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useShownAgain } from "@/app/shown-again";
import { StatusPage } from "@/app/layout/StatusPages";
import { Icon } from "@/app/layout/twc";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { useQuery } from "@tanstack/react-query";
import { payQuoteFn } from "@/features/billing/fns";
import { viewerQuery } from "@/features/members/queries";
import { Notice } from "@/features/applications/twc-fields";
import { LegalNote } from "@/features/legal/LegalNote";
import { Button } from "@/ui";
import { PRICE, isAppliedPlan, planName, usd, type AppliedPlan } from "@/features/membership/plans";

/**
 * /join/pay: step 5 of joining (membership payments slice B3), reached from a sent application or the link in her
 * thank-you email. Membership is yearly only (owner's decision, 2026-12-15), then Stripe's own page saves her card; nothing is charged here. The link is
 * checked by the server when she goes on; the plan shown is the one it names.
 */
export const Route = createFileRoute("/join_/pay")({
  validateSearch: (raw: Record<string, unknown>): { t?: string } => ({ t: typeof raw.t === "string" && raw.t.length <= 200 ? raw.t : undefined }),
  head: () => ({ meta: [{ title: "Save your card — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: JoinPay,
});

/** The plan a link names, for what the page shows; the server checks the link itself. */
const planOf = (t: string | undefined): AppliedPlan | undefined => {
  const plan = t?.split(".")[1];
  return isAppliedPlan(plan) ? plan : undefined;
};

/** Each plan's yearly list price; the only period there is. */
const LIST: Record<AppliedPlan, string> = { member: `${usd(PRICE.member.year)} a year`, business: `${usd(PRICE.business.year)} a year` };

function JoinPay() {
  const { t } = Route.useSearch();
  const plan = planOf(t);
  const [sending, setSending] = React.useState(false);
  const [failure, setFailure] = React.useState<string>();
  useShownAgain(() => setSending(false));
  const member = useQuery(viewerQuery).data?.member === true;
  // Where her price differs from the list (the founding free year), the price line says both.
  const quote = useQuery({ queryKey: ["pay-quote", t], queryFn: () => payQuoteFn({ data: { t: t! } }), enabled: !!t && !!plan, staleTime: Infinity, retry: false }).data;
  if (!t || !plan) {
    return <StatusPage bare script="step 5 of 5" title="This link isn’t complete." intro="Open the payment link from your thank-you email again, or write to us at info@thewomenscollective.club." />;
  }
  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    const period = "year";
    setSending(true);
    setFailure(undefined);
    try {
      const { url } = await postApi<{ url: string }>("/api/billing/setup", { t, period });
      // Stripe's page is a top-level navigation, which the page's CSP doesn't govern.
      window.location.assign(url);
    } catch (error) {
      setFailure(error instanceof Refusal ? error.message : "Something went wrong. Please try again.");
      setSending(false);
    }
  };
  return (
    <StatusPage bare script="step 5 of 5" title="Save your card." intro={`Your plan: ${planName(plan) ?? plan}. Nothing is charged until you’re approved. If you’re already a member, your plan starts when you save your card.`}>
      <form method="post" noValidate onSubmit={(e) => void onSubmit(e)} className="flex w-full max-w-[62ch] flex-col gap-6">
        {quote?.changed && (
          <Notice titleAs="h3" title="Please confirm your new price.">
            <p>{quote.changed}</p>
            <p>We haven’t charged you, and your card stays saved. Save your card again to go on at the new price.</p>
          </Notice>
        )}
        <p className="twc-lede">Your price: <b className="font-semibold">{quote?.year ?? LIST[plan]}</b>, paid yearly.</p>
        <p className="twc-fmono">Founding members’ free year is applied for you. You enter your card on Stripe’s secure page, and can change it later.</p>
        <p className="text-[15px]"><LegalNote pages={["/terms", "/privacy"]} /></p>
        {failure && <Notice titleAs="h3" tone="danger" role="alert" title="We couldn’t open the payment page."><p>{failure}</p></Notice>}
        <Button type="submit" busy={sending} busyLabel="Opening Stripe…" className="self-start">
          Save my card on Stripe <Icon name="arrow" className="twc-arrow" />
        </Button>
        {/* A member came from her billing page, not from an application's email. */}
        {member
          ? <Link to="/account/billing" className="twc-inlink twc-hit self-start text-pretty">Do this later: back to your billing page</Link>
          : <Link to="/join/thanks" state={(prev) => ({ ...prev })} className="twc-inlink twc-hit self-start text-pretty">Do this later: the link is in your thank-you email</Link>}
      </form>
    </StatusPage>
  );
}
