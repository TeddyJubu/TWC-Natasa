// Going on and going back: a list's pages, a carousel's or a month's arrows, the way back, the trail, the skip link.
// Look and motion: pager.css.
import * as React from "react";
import { Link, type LinkComponent } from "@tanstack/react-router";
import { cn } from "@/index";
import { Button, IconButton } from "./button";
import { Icon } from "./icon";

/**
 * Previous or next, as an arrow in a ring. `end` is the end of the list: it fades and does nothing, but keeps the focus
 * of whoever just pressed it there (a `disabled` button would drop it).
 */
export function ArrowButton({ dir, label, end, disabled, onClick, className }: { dir: "prev" | "next"; label: string; end?: boolean; disabled?: boolean; onClick: () => void; className?: string }) {
  return (
    <IconButton label={label} lean={dir === "prev" ? "left" : "right"} disabled={disabled} aria-disabled={end || undefined} onClick={end ? undefined : onClick} className={cn("ui-arrow", className)}>
      <Icon name={dir === "prev" ? "arrow-left" : "arrow-right"} className="size-4" />
    </IconButton>
  );
}

/** The pages of a list. `prev` and `next` in words draw two buttons with them; without, two arrows. `children` is where she is ("Page 2 of 5"). */
export function Pager({ label, prev, next, atStart, atEnd, onPrev, onNext, className, children }: {
  label: string; prev?: string; next?: string; atStart: boolean; atEnd: boolean; onPrev: () => void; onNext: () => void; className?: string; children?: React.ReactNode;
}) {
  const words = (text: string, end: boolean, go: () => void) => (
    <Button variant="outline" size="compact" aria-disabled={end || undefined} onClick={end ? undefined : go}>{text}</Button>
  );
  return (
    <nav aria-label={label} className={cn("ui-pager", !prev && "ui-pager--arrows", className)}>
      {prev ? words(prev, atStart, onPrev) : <ArrowButton dir="prev" label="Previous page" end={atStart} onClick={onPrev} />}
      {children && <div className="ui-pager__at">{children}</div>}
      {next ? words(next, atEnd, onNext) : <ArrowButton dir="next" label="Next page" end={atEnd} onClick={onNext} />}
    </nav>
  );
}

/** `caps` is the public pages' typewriter capitals; `plain` the signed-in tools' words. */
type BackLook = { look?: "caps" | "plain"; className?: string; children?: React.ReactNode };
const backClass = (look: BackLook["look"] = "plain", className?: string) => cn("ui-back", look === "caps" && "ui-back--caps", className);
const Arrow = () => <Icon name="arrow-left" className="size-4" />;

/** The way back to the list a page came from, typed as the router's `Link`. */
export const BackLink = (({ look, className, children, ...rest }: BackLook & Record<string, unknown>) => (
  <Link {...(rest as React.ComponentProps<typeof Link>)} className={backClass(look, className)}><Arrow />{children}</Link>
)) as unknown as LinkComponent<(props: BackLook & React.ComponentProps<"a">) => React.ReactNode>;

/** The same, where the list is on this page. */
export function BackButton({ look, className, children, ...rest }: BackLook & Omit<React.ComponentProps<"button">, "type">) {
  return <button {...rest} type="button" className={backClass(look, className)}><Arrow />{children}</button>;
}

/** Where a page sits: its parents as links, then itself. */
export function Breadcrumb({ trail, here, className }: { trail: React.ReactElement[]; here: string; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={cn("ui-crumbs", className)}>
      <ol>
        {trail.map((link, i) => <li key={i}>{link}</li>)}
        <li aria-current="page"><span aria-hidden>/ </span>{here}</li>
      </ol>
    </nav>
  );
}

/** The first stop of every page for a keyboard: past the header to `#main`. It drops in from the top edge when focused. */
export function SkipLink() {
  return <a href="#main" className="ui-skip">Skip to content</a>;
}
