import { cn } from "@/index";
import { BADGES, type BadgeId } from "./rules";

/** The tape colours, in turn: butter, blush, mint, each with ink text (AA on all three). */
const TAPE = ["bg-sb-butter rotate-[4deg]", "bg-sb-blush -rotate-[3deg]", "bg-sb-ev-mint rotate-[2deg]"];
/** Torn tape ends, and the faint diagonal weave of washi tape. */
const WASHI =
  "px-3.5 pt-[5px] pb-1 font-plex text-[10px]/[1.2] font-semibold uppercase tracking-[0.08em] text-sb-ink " +
  "bg-[repeating-linear-gradient(-45deg,rgb(255_255_255/0.28)_0_6px,transparent_6px_12px)] " +
  "[clip-path:polygon(0_8%,5%_0,9%_10%,14%_0,86%_0,91%_10%,95%_0,100%_8%,100%_92%,95%_100%,91%_90%,86%_100%,14%_100%,9%_90%,5%_100%,0_92%,3%_50%)] " +
  "motion-reduce:rotate-0";

export interface BadgeStickersProps {
  /** Her badges, in the order to show them (memberBadgesQuery gives them in the spec's order). */
  badges: readonly BadgeId[];
  /** At most this many stickers (the card's corner holds 3). */
  max?: number;
  /** Placement on the card or profile (the list itself is a plain column, right-aligned). */
  className?: string;
}

/**
 * Up to `max` badges as washi-tape stickers (Lexicon spec §2 "up to 3 badge stickers in the corner" and §7). Nothing
 * at all when she has none: no empty list, no placeholder.
 * @example <BadgeStickers badges={badges[card.key] ?? []} max={3} className="absolute top-2.5 -right-2" />
 */
export function BadgeStickers({ badges, max = 3, className }: BadgeStickersProps) {
  // Past `max`, Ambassador (who to write to in a constellation) is never the one left out.
  const known = badges.filter((b) => b in BADGES);
  const kept = new Set([...known].sort((a, b) => Number(b === "ambassador") - Number(a === "ambassador")).slice(0, Math.max(0, max)));
  const shown = known.filter((b) => kept.has(b));
  if (!shown.length) return null;
  return (
    <ul aria-label="Badges" className={cn("m-0 flex list-none flex-col items-end gap-1.5 p-0", className)}>
      {shown.map((id, i) => (
        <li key={id} className={cn(WASHI, TAPE[i % TAPE.length])}>{BADGES[id].label}</li>
      ))}
    </ul>
  );
}
