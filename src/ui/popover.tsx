// Popover: a small sheet under the button that opened it (the bell, the account menu, Me too). Look: popover.css.
// What is in it belongs to the page; a list of things to do is a Menu.
import * as React from "react";
import { PopoverContent } from "@ui-sdk/react/popover";
import { cn } from "@/index";

export { Popover, PopoverTrigger } from "@ui-sdk/react/popover";

export type PopoverPanelProps = React.ComponentProps<typeof PopoverContent> & {
  className?: string;
  /** `sheet` is the canvas's square panel with its hard shadow; `soft` the Lexicon's round-cornered note. */
  look?: "sheet" | "soft";
};

/**
 * Put it in a `Popover` after its `PopoverTrigger`. It grows out of that button, is never taller than the room there
 * is, and scrolls past that.
 */
export function PopoverPanel({ look = "sheet", side = "bottom", align = "end", sideOffset = 8, className, ...rest }: PopoverPanelProps) {
  return <PopoverContent side={side} align={align} sideOffset={sideOffset} {...rest} className={cn("ui-popover", look === "soft" && "ui-popover--soft", className)} />;
}
