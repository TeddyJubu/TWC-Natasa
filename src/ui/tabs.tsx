// Tabs: one view of several in the same space (ui-sdk's, with its arrow keys), and TabLinks, the same row where each tab
// is a page with its own address. Look and motion: tabs.css; the mark that slides between them: slide.ts.
import * as React from "react";
import { Link, type LinkComponent } from "@tanstack/react-router";
import { Tabs as Root, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { cn } from "@/index";
import { moveAlong, useSlide } from "./slide";

/** `pill` a switch in one ring; `outline` a pill each, on the public pages; `words` bold words over an ink line, for a feed's toolbar. */
export type TabLook = "pill" | "outline" | "words";

/** `className="contents"` lets the list and the panels take the page's own gaps. */
export function Tabs<T extends string>({ value, onChange, className, children }: { value: T; onChange: (value: T) => void; className?: string; children: React.ReactNode }) {
  return <Root value={value} onValueChange={(next) => { if (next) onChange(next as T); }} className={className}>{children}</Root>;
}

/** The row. `label` says what is being switched. `compact` is for a toolbar (44px on a phone, 32px from lg). */
export function TabList({ label, look = "pill", size, className, children }: { label: string; look?: TabLook; size?: "compact"; className?: string; children: React.ReactNode }) {
  const row = React.useRef<HTMLDivElement>(null);
  useSlide(row);
  return (
    <TabsList ref={row} aria-label={label} className={cn("ui-tabs ui-slides", `ui-tabs--${look}`, size && `ui-tabs--${size}`, className)}>
      {children}<span aria-hidden className="ui-slide" />
    </TabsList>
  );
}

/** One tab. `controls` names a panel that isn't a TabPanel: one form whose words change with the tab. `label` is its name in one piece when it holds a `Count`. */
export function Tab({ value, id, controls, label, children }: { value: string; id?: string; controls?: string; label?: string; children: React.ReactNode }) {
  return (
    <TabsTab value={value} id={id} aria-label={label} {...(controls && { "aria-controls": controls })} data-text={typeof children === "string" ? children : undefined} className="ui-tab"
      // Partly past the edge of a row that scrolls, it comes into view when chosen.
      onClick={(e: React.MouseEvent<HTMLElement>) => e.currentTarget.scrollIntoView?.({ block: "nearest", inline: "center" })}>
      {children}
    </TabsTab>
  );
}

/** `keepMounted` keeps unsaved words in a panel while another is looked at. */
export function TabPanel({ value, id, keepMounted, className, children }: { value: string; id?: string; keepMounted?: boolean; className?: string; children: React.ReactNode }) {
  return <TabsPanel value={value} id={id} keepMounted={keepMounted} className={cn("ui-tabpanel", className)}>{children}</TabsPanel>;
}

const ms = (el: Element, name: string) => parseFloat(getComputedStyle(el).getPropertyValue(name)) || 0;

/**
 * Round the panels: when `on` changes, what is in them fades in and the box grows or shrinks to it, so the page below
 * never jumps. The first view is simply there. Reduced motion: the fade alone.
 */
export function TabPanels({ on, className, children }: { on: string; className?: string; children: React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null);
  const height = React.useRef(0);
  const was = React.useRef(on);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const from = height.current, to = el.offsetHeight;
    height.current = to;
    if (was.current === on) return;
    was.current = on;
    if (!el.animate) return;
    const easing = "cubic-bezier(0.22, 1, 0.36, 1)";
    const panel = el.querySelector(":scope > [data-selected]");
    for (const child of panel?.children ?? []) child.animate({ opacity: [0, 1] }, { duration: ms(el, "--ui-dur"), easing: "ease-out" });
    if (Math.abs(from - to) < 2 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    el.animate({ height: [`${from}px`, `${to}px`], overflow: ["clip", "clip"] }, { duration: ms(el, "--ui-dur"), easing });
  });
  // Between changes it keeps up with content that loads or grows, so the next change starts from what is on the page.
  React.useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => { if (!el.getAnimations?.().length) height.current = el.offsetHeight; });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return <div ref={box} className={cn("ui-tabpanels", className)}>{children}</div>;
}

/**
 * An area's pages as tabs: links, so each keeps its own address. `name` is the row's own, the same on each of its pages,
 * so the line slides on from the tab she left. `scrolls` keeps them on one line that scrolls sideways below lg, opening
 * with the current one in view.
 */
export function TabLinks({ label, name, scrolls, className, children }: { label: string; name: string; scrolls?: boolean; className?: string; children: React.ReactNode }) {
  const row = React.useRef<HTMLElement>(null);
  const centred = React.useRef<Element | null>(null);
  React.useLayoutEffect(() => {
    const el = row.current, here = el?.querySelector('[aria-current="page"]');
    if (!scrolls || !el || !here || centred.current === here) return;
    centred.current = here;
    const tab = here.getBoundingClientRect(), box = el.getBoundingClientRect();
    el.scrollLeft += tab.left + tab.width / 2 - (box.left + box.width / 2);
  });
  useSlide(row, name);
  return (
    <div className={cn("ui-tablinks", className)}>
      <nav ref={row} aria-label={label} onKeyDown={moveAlong} className={cn("ui-tabs ui-tabs--line ui-slides", scrolls && "ui-tabs--scrolls")}>
        {children}<span aria-hidden className="ui-slide" />
      </nav>
    </div>
  );
}

/** One page of the area, typed as the router's `Link`. */
export const TabLink = (({ current, children, ...rest }: { current: boolean; children: string } & Record<string, unknown>) => (
  <Link {...(rest as React.ComponentProps<typeof Link>)} activeOptions={{ exact: true }} aria-current={current ? "page" : undefined} data-text={children} className="ui-tab">{children}</Link>
)) as unknown as LinkComponent<(props: { current: boolean; children: string } & Omit<React.ComponentProps<"a">, "children" | "className">) => React.ReactNode>;
