// Links that look like buttons, and links in text. A page of this site is a router `Link`; anywhere else is an anchor.
import * as React from "react";
import { Link, type LinkComponent } from "@tanstack/react-router";
import { cn } from "@/index";
import { buttonClass, textLinkClass, type ButtonLook, type TextLook } from "./button-class";

type Look = ButtonLook & { className?: string };

/** A page of this site, as a button. Typed as the router's `Link`: `to`, `params`, `search` and `hash` are checked. */
export const ButtonLink = (({ variant, size, className, ...rest }: Look & Record<string, unknown>) =>
  <Link {...(rest as React.ComponentProps<typeof Link>)} className={buttonClass({ variant, size }, className)} />) as unknown as LinkComponent<(props: Look & React.ComponentProps<"a">) => React.ReactNode>;

/** Another site, a file or a mailto, as a button. `newTab` opens it apart, tells the other side nothing, and says so to a screen reader. */
export function ButtonAnchor({ variant, size, className, newTab, children, ...rest }: Look & React.ComponentProps<"a"> & { newTab?: boolean }) {
  return (
    <a {...rest} {...(newTab && { target: "_blank", rel: "noopener noreferrer" })} className={buttonClass({ variant, size }, className)}>
      {children}{newTab && <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  );
}

export const TextLink = (({ look, className, ...rest }: { look?: TextLook; className?: string } & Record<string, unknown>) =>
  <Link {...(rest as React.ComponentProps<typeof Link>)} className={textLinkClass(look, className)} />) as unknown as LinkComponent<(props: { look?: TextLook } & React.ComponentProps<"a">) => React.ReactNode>;

export function TextAnchor({ look, className, newTab, children, ...rest }: { look?: TextLook; newTab?: boolean } & React.ComponentProps<"a">) {
  return (
    <a {...rest} {...(newTab && { target: "_blank", rel: "noopener noreferrer" })} className={textLinkClass(look, className)}>
      {children}{newTab && <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  );
}

/** An action that reads as a link ("Forgot password?", "Discard changes"): a real button, 44px tall to a finger. With
 *  `look="tool"` and `aria-pressed` it is on or off, its word on ink while on (a composer's kinds). */
export function TextButton({ look, className, type = "button", ...rest }: { look?: TextLook } & React.ComponentProps<"button">) {
  return <button {...rest} type={type} className={textLinkClass(look, cn("twc-hit", className))} />;
}
