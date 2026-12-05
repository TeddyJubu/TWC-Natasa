// Test-only: a complete /join application, as the page sends it, for tests that store one through the server.
import type { ApplicationAnswers, ApplicationInput } from "./schema";

/** Today's UTC date: a signing date the check accepts (also under fake timers, which fake Date). */
const today = () => new Date().toISOString().slice(0, 10);

/** A complete application from `email`, with any answers or fields replaced. It passes checkApplication. */
export function sampleApplication(email: string, over: Partial<Omit<ApplicationInput, "answers">> & { answers?: Partial<ApplicationAnswers> } = {}): ApplicationInput {
  const { answers, ...fields } = over;
  const neighborhood = fields.neighborhood ?? "Williamsburg";
  return {
    email,
    fullName: "Rosa Diaz",
    neighborhood,
    ...fields,
    answers: {
      phone: "718-555-0100",
      basedIn: neighborhood,
      area: "North Brooklyn",
      connection: ["I live here"],
      role: "Baker",
      story: "I bake bread for the block.",
      industry: ["Food and hospitality"],
      communityGoals: ["Referrals"],
      idealReferral: "Cafés that need a wholesale baker.",
      memberSupport: ["Give referrals"],
      partner: { choice: "no" },
      newsletter: { subscribe: false },
      communityGuidelines: true,
      signature: "Rosa Diaz",
      date: today(),
      finalConfirmation: true,
      ...answers,
    },
  };
}
