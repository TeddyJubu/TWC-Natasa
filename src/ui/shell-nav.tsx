// The links in the site's frames: a header's words with a line that draws itself, and the admin sidebar's rows with one
// bar that slides to the page she is on. The frames themselves stay where they are (AppLayout, AirShell, AppShell).
import * as React from "react";
import { Link, type LinkComponent } from "@tanstack/react-router";
import { cn } from "@/index";
import { Count } from "./chip";
import { Icon, type IconName } from "./icon";
import { useSlide } from "./slide";

/** `current` is for a header that says itself which page it is on; without it the router does. */
type NavLook = { current?: boolean; className?: string; children?: React.ReactNode };

/** Where the header says itself, the router may still mark a link only on its very own address: by default it calls
 *  /account "active" on /account/does-not-exist and /account/notifications too, and an active link always gets
 *  aria-current="page", whatever `current` said (UX audit GLB-02's re-check). */
const OWN_ADDRESS = { exact: true } as const;

/** A word in a header, typed as the router's `Link`. The line is as long as the word, however wide the tap target. */
export const NavLink = (({ current, className, children, ...rest }: NavLook & Record<string, unknown>) => (
  <Link
    {...(current !== undefined && { activeOptions: OWN_ADDRESS })} {...(rest as React.ComponentProps<typeof Link>)}
    {...(current !== undefined && { "aria-current": current ? "page" : undefined })} className={cn("ui-navlink", className)}
  ><span>{children}</span></Link>
)) as unknown as LinkComponent<(props: NavLook & React.ComponentProps<"a">) => React.ReactNode>;

/** The same for a page the server must answer itself (a plain anchor). */
export function NavAnchor({ className, children, ...rest }: React.ComponentProps<"a">) {
  return <a {...rest} className={cn("ui-navlink", className)}><span>{children}</span></a>;
}

/** Round every list of the sidebar, so the bar slides from any row to any other, on to the next page. Arrow keys are the page's. */
export function SideNav({ name, className, children }: { name?: string; className?: string; children: React.ReactNode }) {
  const row = React.useRef<HTMLDivElement>(null);
  useSlide(row, name);
  return <div ref={row} className={cn("ui-side ui-slides", className)}>{children}<span aria-hidden className="ui-slide" /></div>;
}

/** One row of it. `exact`, or the router would call Home (/admin) the current page on every admin page; the hash too, or a link to a part of Home on Home itself. `badge` is how much waits on her there. */
export const SideLink = (({ icon, label, current, badge, ...rest }: { icon: IconName; label: string; current: boolean; badge?: number } & Record<string, unknown>) => (
  <Link {...(rest as React.ComponentProps<typeof Link>)} activeOptions={{ exact: true, includeHash: true }} aria-current={current ? "page" : undefined} className="ui-side__link">
    <Icon name={icon} className="size-4.5" /><span className="ui-side__label" data-text={label}>{label}</span>{badge ? <><Count value={badge} tone="pending" /><span className="sr-only">, {badge} waiting</span></> : null}
  </Link>
)) as unknown as LinkComponent<(props: { icon: IconName; label: string; current: boolean; badge?: number } & Omit<React.ComponentProps<"a">, "children" | "className">) => React.ReactNode>;
