// The three-star mark beside a club address on the Mail screen (TWCN-27): white stars on a disc in the constellation's
// colour for a constellation address (`[data-con]` gives `--con` the site's own colour, twc-lexicon.css; the owner's
// choice, 2026-12-13), on an ink disc for info@, support@, hello@ and any other. Decorative: the address beside it says
// which it is.
import { cn } from "@/index";
import { senderConstellation } from "./senders";

/** The canvas mark's three stars (docs/design-canvas/logos/mark-ink.webp), measured into a 512 square around its
 *  centre; the disc (r 192) just clears their points. */
const STARS = [
  "304.8,83.5 323.1,135.9 378.6,137.1 334.3,170.6 350.4,223.8 304.8,192.1 259.2,223.8 275.3,170.6 231,137.1 286.6,135.9",
  "196.3,205.2 211.5,249 257.8,249.9 220.9,277.8 234.3,322.1 196.3,295.7 158.3,322.1 171.7,277.8 134.9,249.9 181.1,249",
  "284.8,325.6 298.4,364.8 339.9,365.6 306.8,390.7 318.8,430.4 284.8,406.7 250.7,430.4 262.8,390.7 229.7,365.6 271.2,364.8",
];

export function ClubMark({ address, className }: { address: string; className?: string }) {
  const con = senderConstellation(address)?.con;
  return (
    <svg viewBox="64 64 384 384" aria-hidden="true" focusable="false" data-con={con} className={cn("size-5 shrink-0", className)}>
      <circle cx="256" cy="256" r="192" className={con ? "fill-(--con)" : "fill-sb-ink"} />
      {STARS.map((points) => <polygon key={points} points={points} className="fill-sb-paper" />)}
    </svg>
  );
}
