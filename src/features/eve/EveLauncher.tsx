// Eve's button on every admin page: floating at the corner from lg; below it in the menu bar (`EveBarButton`),
// where nothing floats over a page's controls. The chat itself (and its libraries) loads on the first open. The root route
// remounts its page on every navigation, so Eve has its own small React root: the conversation survives moving between
// admin pages (a link in an answer moves with the router, site-nav.ts) and is read back from the server on returning to the admin area. On a phone the chat is the whole screen, above the keyboard.
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ConstellationLogo, cn } from "@/index";
import { Button, buttonClass, Loading } from "@/ui";
import { usePhone } from "@/app/layout/narrow";
import { setSiteNavigator } from "./site-nav";

const EveChat = React.lazy(() => import("@eve-chat"));
const RECHECK_MS = 400;

/** Open or closed, shared by the dock and the menu bar's button, which live in two React roots. */
let isOpen = false;
const watchers = new Set<() => void>();
const setOpen = (next: boolean) => {
  isOpen = next;
  for (const changed of watchers) changed();
};
const watchOpen = (changed: () => void) => {
  watchers.add(changed);
  return () => { watchers.delete(changed); };
};
const useOpen = () => React.useSyncExternalStore(watchOpen, () => isOpen, () => false);

const PANEL_ID = "eve-panel";

/** Eve's button below lg: in the menu bar (AppShell), where a narrow phone's shows the mark alone. */
export function EveBarButton({ className }: { className?: string }) {
  const open = useOpen();
  return (
    <Button variant="paper" data-eve-bar="" aria-label={open ? "Close Eve" : "Open Eve"} aria-expanded={open} aria-controls={PANEL_ID}
      onClick={() => setOpen(!open)} className={cn("eve-bar-btn", className)}>
      <ConstellationLogo variant="ink" alt="" sizes="20px" className="w-5 shrink-0" />
      <span>Eve</span>
    </Button>
  );
}

/**
 * The chat over a phone's whole screen: the page behind neither scrolls (eve-dock.css) nor takes focus, and the panel
 * keeps to the part of the screen the keyboard leaves (`--eve-top`, `--eve-height`). Left alone while she is zoomed in.
 */
function useWholeScreen(on: boolean, dock: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    const el = dock.current;
    if (!on || !el) return;
    const behind = [...document.body.children].filter((child) => !child.contains(el) && !child.hasAttribute("inert"));
    for (const child of behind) child.setAttribute("inert", "");
    const screen = window.visualViewport;
    const fit = () => {
      if (!screen || screen.scale > 1.01) return;
      el.style.setProperty("--eve-top", `${screen.offsetTop}px`);
      el.style.setProperty("--eve-height", `${screen.height}px`);
    };
    fit();
    screen?.addEventListener("resize", fit);
    screen?.addEventListener("scroll", fit);
    return () => {
      for (const child of behind) child.removeAttribute("inert");
      screen?.removeEventListener("resize", fit);
      screen?.removeEventListener("scroll", fit);
      el.style.removeProperty("--eve-top");
      el.style.removeProperty("--eve-height");
    };
  }, [on, dock]);
}

function EveDock() {
  const open = useOpen();
  const [opened, setOpened] = React.useState(false);
  if (open && !opened) setOpened(true);
  const dock = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const phone = usePhone();
  useWholeScreen(open && phone, dock);
  const focusBack = React.useRef(false);
  const close = () => {
    focusBack.current = true;
    setOpen(false);
  };
  // Back to the button that shows, once the page behind takes focus again (after useWholeScreen's own effect).
  React.useEffect(() => {
    if (open || !focusBack.current) return;
    focusBack.current = false;
    const bar = document.querySelector<HTMLElement>("[data-eve-bar]");
    (bar?.getClientRects().length ? bar : trigger.current)?.focus();
  }, [open]);

  return (
    <EveDockView ref={dock} trigger={trigger} open={open} onOpenChange={setOpen} onEscape={close}>
      {opened && (
        <React.Suspense fallback={<Loading className="p-4">Opening Eve…</Loading>}>
          <EveChat open={open} onClose={close} />
        </React.Suspense>
      )}
    </EveDockView>
  );
}

/**
 * The dock as drawn: the panel over the corner button, which says Open or Close. On the admin pages EveDock gives it
 * its state and the chat; the workbench draws it alone. `air app-ground` give it the signed-in pages' tokens and type,
 * since it lives in its own root outside the page.
 */
export function EveDockView({ open, onOpenChange, onEscape, trigger, ref, className, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; onEscape: () => void; trigger?: React.Ref<HTMLButtonElement>;
  ref?: React.Ref<HTMLDivElement>; className?: string; children?: React.ReactNode;
}) {
  return (
    <Collapsible ref={ref} open={open} onOpenChange={onOpenChange} className={cn("eve-dock air app-ground", className)}>
      <CollapsiblePanel
        id={PANEL_ID}
        keepMounted
        role="region"
        aria-label="Eve, your admin assistant"
        className="eve-panel"
        onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) onEscape(); }}
      >
        {children}
      </CollapsiblePanel>
      <CollapsibleTrigger ref={trigger} aria-label={open ? "Close Eve" : "Open Eve"} className={buttonClass({ variant: "paper" }, "eve-trigger")}>
        <ConstellationLogo variant="ink" alt="" sizes="20px" className="w-5 shrink-0" />
        <span>Eve</span>
      </CollapsibleTrigger>
    </Collapsible>
  );
}

let dock: { root: Root; host: HTMLElement } | null = null;
let holders = 0;
let timer: number | undefined;

/**
 * Removes the dock a moment after the last admin page lets go, once the address has left the admin area. The timer can
 * outlive the page itself (a test's window torn down, a closing tab): with no window left there is nothing to remove.
 */
function removeWhenLeft() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (typeof window === "undefined" || holders > 0 || !dock) return;
    if (/^\/admin(\/|$)/.test(window.location.pathname)) return removeWhenLeft();
    dock.root.unmount();
    dock.host.remove();
    dock = null;
    setOpen(false);
  }, RECHECK_MS);
}

function holdDock(queryClient: QueryClient) {
  holders += 1;
  window.clearTimeout(timer);
  if (!dock) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    root.render(<QueryClientProvider client={queryClient}><EveDock /></QueryClientProvider>);
    dock = { root, host };
  }
  return () => {
    holders -= 1;
    if (holders === 0) removeWhenLeft();
  };
}

export function EveLauncher() {
  const queryClient = useQueryClient();
  // The chat lives in a root of its own, outside the router: a link in an answer moves with this router, not a page load.
  const router = useRouter({ warn: false });
  React.useEffect(() => holdDock(queryClient), [queryClient]);
  React.useEffect(() => (router ? setSiteNavigator((path) => { void router.history.push(path); }) : undefined), [router]);
  return null;
}
