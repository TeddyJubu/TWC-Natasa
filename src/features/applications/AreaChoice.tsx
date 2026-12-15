import { Link } from "@tanstack/react-router";
import { ChoiceCard, ChoiceCards, ChoiceText } from "@/ui";
import { AREAS, type Area } from "./schema";
import type { PlanId } from "@/features/membership/plans";
import { FindConstellation } from "@/app/canvas/FindConstellation";

/** Each area's colour field: its constellation band colour from the canvas. */
const FIELD: Record<string, string> = {
  "north-brooklyn": "twc-c-band-lime", queens: "twc-c-band-purple", "brownstone-brooklyn": "twc-c-sky", "uptown-manhattan": "twc-c-band-butter", "downtown-manhattan": "twc-c-band-red",
};

/** What plain /join shows first: one link per area, so it works before the page's script has loaded. */
export function AreaChoice({ plan }: { plan?: PlanId } = {}) {
  return (
    <section aria-labelledby="area-title" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 id="area-title" className="twc-h3">Which area is yours?</h2>
        <p className="twc-lede">Choose where you live, work or run your business. The application is the same for every area.</p>
      </div>
      <ChoiceCards>
        {AREAS.map((a, i) => (
          <ChoiceCard key={a.id} to="/join" search={{ area: a.id, ...(plan && { plan }) }} index={i} name={a.name} tone={FIELD[a.id]}>
            <ChoiceText>{a.neighborhoods.join(", ")} and nearby</ChoiceText>
          </ChoiceCard>
        ))}
      </ChoiceCards>
      <FindConstellation H="h3" plan={plan} className="px-0" />
    </section>
  );
}

/** Above the form: the area it's for, and the others. The form stays mounted, so her answers stay too. */
export function AreaSwitch({ area, plan }: { area: Area; plan?: PlanId }) {
  return (
    <p className="text-[15px] text-sb-muted">
      Applying in <b className="font-semibold text-sb-ink">{area.name}</b>.{" "}
      {/* On phones a sentence of links is hard to tap: "Switch to:" once, then each area's name as its own 44px target. */}
      <span aria-hidden className="sm:hidden">Switch to:</span>
      <span className="max-sm:flex max-sm:flex-wrap max-sm:gap-x-5">
        {AREAS.filter((a) => a.id !== area.id).map((a, i) => (
          <span key={a.id}>
            {i > 0 && <span className="max-sm:hidden"> · </span>}
            <Link to="/join" search={{ area: a.id, ...(plan && { plan }) }} replace className="twc-inlink relative max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"><span className="max-sm:sr-only">Switch to </span>{a.name}</Link>
          </span>
        ))}
      </span>
    </p>
  );
}
