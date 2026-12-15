// Small shared pieces of the public scrapbook kit (classes in src/app/twc.css). App-only.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { Icon as UiIcon } from "@/ui/icon";

/** The public pages' old names for the library's icons, drawn thinner. New code takes `Icon` from `@/ui`. */
const NAMES = { arrow: "arrow-right", arrowLeft: "arrow-left", arrowUp: "arrow-up-right", clock: "clock", pin: "map-pin", plus: "plus" } as const;
export const Icon = ({ name, className }: { name: keyof typeof NAMES; className?: string }) => <UiIcon name={NAMES[name]} weight="light" className={cn("size-4", className)} />;

export const JOIN_HREF = "/join";
export const JOIN_CLASS = "twc-btn";
/** The one join call to action: the canvas's solid ink pill to `/join`, worded as the Tiers spec's sign-up table (§6)
 *  words it at that spot. `area` and `plan` are the steps already chosen there (a constellation's own button, a pricing
 *  column's), which the join flow then skips; without them the flow starts at choosing a constellation. `className` is
 *  for layout and size. */
export function JoinButton({ className, style, onClick, area, plan, children = "Join us" }: {
  className?: string; style?: React.CSSProperties; onClick?: () => void; area?: string; plan?: "member" | "business"; children?: React.ReactNode;
}) {
  return (
    <Link to={JOIN_HREF} search={area || plan ? { ...(area && { area }), ...(plan && { plan }) } : undefined} onClick={onClick} style={style} className={cn(JOIN_CLASS, className)}>
      {children} <Icon name="arrow" className="twc-arrow" />
    </Link>
  );
}
