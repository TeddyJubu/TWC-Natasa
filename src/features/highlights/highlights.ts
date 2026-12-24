// Monday Highlights (Tiers spec §2, Lexicon spec §6; task SYE-84): the shapes the admin picker reads. The site records
// each Monday's pick and shows an admin the facts she stored; members see one thing of it, "Featured this week" on her
// card that week (lexiconDirectory), visitors nothing, and nothing is sent.
import type { ConId, ProfileStar, Visibility } from "@/features/lexicon/prompts";

/** Months after which a Business member with no pick is overdue her yearly spotlight (Tiers §2, Business). */
export const OVERDUE_MONTHS = 12;
/** Past Mondays the picker lists. */
export const PAST_WEEKS = 12;

export type HighlightFacts = {
  name: string; role: string; business: string; neighborhood: string; constellation: string; website: string;
  currently: string; profileUrl: string; answers: { label: string; text: string; visibility: Visibility }[];
};
export type HighlightCandidate = {
  id: string; name: string; catalogueNumber: number; tier: string; con?: ConId; star: ProfileStar;
  /** The Monday of her last pick, if any. */
  lastPicked: string | null;
  /** Business benefits (Business, Nonprofit): owed one a year; `overdue` when 12 months have passed with none. */
  guaranteed: boolean; overdue: boolean;
  facts: HighlightFacts;
};
export type HighlightPick = { week: string; memberId: string; name: string; pickedBy: string | null; pickedAt: string;
  /** This week's or a later one's member who is no longer listed, or whose plan can't be picked: her card isn't marked. */
  unlisted?: true };
export type AdminHighlights = { current: string; picks: HighlightPick[]; candidates: HighlightCandidate[] };

/** Her facts as plain lines, ready to paste. */
export function factsText(f: HighlightFacts): string {
  return [
    f.name,
    [f.role, f.business].filter(Boolean).join(", "),
    [f.neighborhood, f.constellation].filter(Boolean).join(" · "),
    f.website,
    f.currently && `Currently: ${f.currently}`,
    ...f.answers.map((a) => `${a.label} ${a.text}`),
    f.profileUrl,
  ].filter(Boolean).join("\n");
}
