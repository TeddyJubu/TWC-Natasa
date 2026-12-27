// The pill's classes (button.css), shared by Button and the links that look like one.
import { cn } from "@/index";

/**
 * `primary` is ink, the one action a view is for; `outline` is every other; `danger` can't be undone. `outline-quiet` and
 * `danger-quiet` are those pills drawn as underlined words on a phone, cobalt or wine (Replace and Remove in a long list's
 * rows, quieter than the pills that decide). The rest sit on colour.
 */
export type ButtonVariant = "primary" | "outline" | "outline-quiet" | "danger" | "danger-quiet" | "blue" | "paper" | "on-cobalt" | "butter";
/**
 * `md` 44px; `caps` the canvas's small pill in capitals, 44px; `compact` 36px in the signed-in tools, 44px on a phone;
 * `small` the canvas's `.is-sm` at its own height, 33px in capitals on every ground (a composer's Post), 44px on a phone.
 */
export type ButtonSize = "md" | "caps" | "compact" | "small";
export type ButtonLook = { variant?: ButtonVariant; size?: ButtonSize };

const VARIANT: Record<ButtonVariant, string> = {
  primary: "", outline: "twc-btn--outline", "outline-quiet": "twc-btn--outline twc-btn--quiet", danger: "twc-btn--danger", "danger-quiet": "twc-btn--danger twc-btn--quiet", blue: "twc-btn--blue", paper: "twc-btn--paper", "on-cobalt": "twc-btn--on-cobalt", butter: "twc-btn--butter",
};
const SIZE: Record<ButtonSize, string> = { md: "", caps: "twc-btn--sm", compact: "twc-btn--compact", small: "twc-btn--small" };

/** The pill's classes, for a part that must render its own element (a ui-sdk trigger or close). Anything else is a component below. */
export const buttonClass = ({ variant = "primary", size = "md" }: ButtonLook = {}, className?: string) =>
  cn("twc-btn", VARIANT[variant], SIZE[size], className);

/**
 * `inline` sits in a sentence, cobalt and underlined; `quiet` takes the text's colour and underlines under the pointer;
 * `tool` stands alone in a row of the signed-in tools ("Change request", "Add another"), cobalt at 13.5px, 44px to a finger.
 */
export type TextLook = "inline" | "quiet" | "tool";
const TEXT: Record<TextLook, string> = { inline: "twc-inlink", quiet: "twc-link", tool: "air-link twc-hit" };
export const textLinkClass = (look: TextLook = "inline", className?: string) => cn(TEXT[look], className);

/** ActButton's look alone, for a menu's or a popover's trigger in the same row; its words are `ActWords`. */
export const actClass = ({ tight, small }: { tight?: boolean; small?: boolean } = {}, className?: string) => cn("ui-act", tight && "ui-act--tight", small && "ui-act--small", className);
