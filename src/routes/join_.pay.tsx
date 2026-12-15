import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { StatusPage } from "@/app/layout/StatusPages";
import { Icon } from "@/app/layout/twc";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { useQuery } from "@tanstack/react-query";
import { payQuoteFn } from "@/features/billing/fns";
import { Choices, Notice } from "@/features/applications/twc-fields";
import { Button } from "@/ui";
import { PRICE, isAppliedPlan, planName, usd, type AppliedPlan } from "@/features/membership/plans";

/**
 * /join/pay: step 5 of joining (membership payments slice B3), reached from a sent application or the link in her
 * thank-you email. Monthly or yearly, then Stripe's own page saves her card; nothing is charged here. The link is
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

const OPTIONS: Record<AppliedPlan, { value: string; label: string }[]> = {
  member: [
    { value: "month", label: `Monthly, ${usd(PRICE.member.month)} a month (a ${PRICE.member.minimumMonths}-month minimum)` },
    { value: "year", label: `Yearly, ${usd(PRICE.member.year)} a year` },
  ],
  business: [
    { value: "month", label: `Monthly, ${usd(PRICE.business.month)} a month (founding members ${usd(PRICE.founderBusiness.month)})` },
    { value: "year", label: `Yearly, ${usd(PRICE.business.year)} a year (founding members ${usd(PRICE.founderBusiness.year)})` },
  ],
};

function JoinPay() {
  const { t } = Route.useSearch();
  const plan = planOf(t);
  const [sending, setSending] = React.useState(false);
  const [failure, setFailure] = React.useState<string>();
  // Where her price differs from the list (the first-year coupon, the founding free year), the period says both.
  const quote = useQuery({ queryKey: ["pay-quote", t], queryFn: () => payQuoteFn({ data: { t: t! } }), enabled: !!t && !!plan, staleTime: Infinity, retry: false }).data;
  if (!t || !plan) {
    return <StatusPage bare script="step 5 of 5" title="This link isn’t complete." intro="Open the payment link from your thank-you email again, or write to us at info@thewomenscollective.club." />;
  }
  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    const period = new FormData(event.currentTarget).get("period");
    if (period !== "month" && period !== "year") return setFailure("Please choose monthly or yearly.");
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
    <StatusPage bare script="step 5 of 5" title="Save your card." intro={`Your plan: ${planName(plan) ?? plan}. Nothing is charged now. Your first payment is taken only when you’re approved, and never before 1 January 2027.`}>
      <form method="post" noValidate onSubmit={(e) => void onSubmit(e)} className="flex w-full max-w-[62ch] flex-col gap-6">
        {quote?.changed && (
          <Notice titleAs="h3" title="Please confirm your new price.">
            <p>{quote.changed}</p>
            <p>We haven’t charged you, and your card stays saved. Choose how to pay and save your card again to go on at the new price.</p>
          </Notice>
        )}
        <Choices type="radio" name="period" legend="How would you like to pay?"
          options={OPTIONS[plan].map((o) => {
            const offer = quote?.[o.value as "month" | "year"];
            return offer ? { ...o, label: `${o.value === "month" ? "Monthly" : "Yearly"}, ${offer}${/ \(a \d+-month minimum\)$/.exec(o.label)?.[0] ?? ""}` } : o;
          })} />
        <p className="twc-fmono">Founding members’ rates are applied for you. You enter your card on Stripe’s secure page, and can change it later.</p>
        {failure && <Notice titleAs="h3" tone="danger" role="alert" title="We couldn’t open the payment page."><p>{failure}</p></Notice>}
        <Button type="submit" busy={sending} busyLabel="Opening Stripe…" className="self-start">
          Save my card on Stripe <Icon name="arrow" className="twc-arrow" />
        </Button>
        <Link to="/join/thanks" state={(prev) => ({ ...prev })} className="twc-inlink twc-hit self-start text-pretty">Do this later: the link is in your thank-you email</Link>
      </form>
    </StatusPage>
  );
}
