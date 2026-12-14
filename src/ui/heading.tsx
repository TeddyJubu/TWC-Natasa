// The canvas's type as components: Heading, Eyebrow, Lede, Index. Look: heading.css.
import * as React from "react";
import { cn } from "@/index";

/** `display` is a page's one headline, then `lg`, `md` and `sm` (26px, a card's). */
export type HeadingSize = "display" | "lg" | "md" | "sm";
const SIZE: Record<HeadingSize, string> = { display: "twc-display", lg: "twc-h2", md: "twc-h3", sm: "twc-s3" };
const BY_LEVEL = { 1: "display", 2: "lg", 3: "md", 4: "sm" } as const;

/** A serif headline. `level` is its place in the page's outline; `size` how big it is, when that isn't the same. */
export function Heading({ level = 2, size = BY_LEVEL[level], className, ...rest }: { level?: 1 | 2 | 3 | 4; size?: HeadingSize } & React.ComponentProps<"h1">) {
  const Tag = `h${level}` as const;
  return <Tag {...rest} className={cn(SIZE[size], className)} />;
}

type Line = { as?: "p" | "span" | "h2" | "h3" | "dt" } & React.ComponentProps<"p">;
/** The tracked capitals over a headline or a group. On the signed-in pages it is small mono. */
export const Eyebrow = ({ as: Tag = "p", className, ...rest }: Line) => <Tag {...(rest as object)} className={cn("twc-eyebrow", className)} />;
/** The muted line or two under a headline. */
export const Lede = ({ className, ...rest }: React.ComponentProps<"p">) => <p {...rest} className={cn("twc-lede", className)} />;
/** A small mono number or date that orders things ("01", "12 Dec"). */
export const Index = ({ as: Tag = "span", className, ...rest }: Line) => <Tag {...(rest as object)} className={cn("twc-index", className)} />;
