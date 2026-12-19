import { ChoiceCard, ChoiceCards, ChoiceText } from "@/ui";
import { AREAS } from "./schema";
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
      {/* The zip search stands beside the list it helps with, under it below 1100px. */}
      <div className="twc-ftwo">
        <ChoiceCards columns={1}>
          {AREAS.map((a, i) => (
            <ChoiceCard key={a.id} look="band" to="/join" search={{ area: a.id, ...(plan && { plan }) }} index={i} name={a.name} tone={FIELD[a.id]}>
              <ChoiceText>{a.neighborhoods.join(", ")} and nearby</ChoiceText>
            </ChoiceCard>
          ))}
        </ChoiceCards>
        <FindConstellation H="h3" plan={plan} className="border border-sb-ink bg-sb-paper p-6" />
      </div>
    </section>
  );
}
