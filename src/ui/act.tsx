// ActButton: a quiet action under a post (Like · 3, Comment · 2, Share). Look and motion: act.css.
import * as React from "react";
import { actClass } from "./button-class";
import { Changing } from "./change";
import { Icon, type IconName } from "./icon";

/** How long a press's pop and its dots last; the CSS draws them in this time. */
const POP_MS = 600;

export type ActButtonProps = Omit<React.ComponentProps<"button">, "children" | "aria-pressed"> & {
  icon?: IconName;
  /** An on/off action (Like): pressed fills its icon and underlines its word. Left out, it is a plain action (Comment). */
  pressed?: boolean;
  /** How many there are, after a middle dot; it rolls up or down as it changes. Its words go in `aria-label`. */
  count?: number;
  /** Turning it on pops the icon and throws a few dots, once, from the press (none under reduced motion). */
  burst?: boolean;
  /** Its last press is still on its way: it keeps its focus and shows what was pressed, but takes no new press. */
  busy?: boolean;
  /** On a phone only its icon and count show, for a row of five; its word is still its name. */
  tight?: boolean;
  /** A reply's own row, under smaller words. */
  small?: boolean;
  children: React.ReactNode;
};

/** The word and, after a middle dot, how many. */
export const ActWords = ({ count, children }: { count?: number; children: React.ReactNode }) => (
  <span><span className="ui-act__w">{children}{count !== undefined && " · "}</span>{count !== undefined && <Changing roll value={count}>{count}</Changing>}</span>
);

/** The words in ink, 44px tall; `type` is "button". */
export function ActButton({ icon, pressed, count, burst, busy, tight, small, className, onClick, type = "button", children, ...rest }: ActButtonProps) {
  const [pop, setPop] = React.useState(0);
  React.useEffect(() => {
    if (!pop) return undefined;
    const t = setTimeout(() => setPop(0), POP_MS);
    return () => clearTimeout(t);
  }, [pop]);
  return (
    <button
      {...rest} type={type} aria-pressed={pressed} data-popping={pop > 0 || undefined} className={actClass({ tight, small }, className)}
      {...(busy && { "aria-busy": true, "aria-disabled": true })}
      onClick={(e) => {
        if (busy) return e.preventDefault();
        if (burst && pressed === false) setPop(Date.now());
        onClick?.(e);
      }}
    >
      {icon && <Icon name={icon} />}
      <ActWords count={count}>{children}</ActWords>
      {pop > 0 && <span aria-hidden key={pop} className="ui-act__dots">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} />)}</span>}
    </button>
  );
}
