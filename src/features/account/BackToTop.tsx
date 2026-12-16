// Back to top on the members' pages (UX audit NAV-06; owner's decision, 2026-12-16: "back-to-top button"; DESIGN.md
// "Internal tools"). Below 1101px the member header scrolls away with the page, so once she is a screen down a small ink
// disc in the window's corner takes her back to it, and focus to the header, where the bell and her account menu are
// the next stops. It sits above an open save bar, never on it. Look and place: `.air-totop` in twc-app.css.
import * as React from "react";
import { Icon, IconButton } from "@/ui";

/** How far down she must be before it shows: one screen. */
const past = () => window.scrollY > window.innerHeight;

export function BackToTop({ header }: { header: React.RefObject<HTMLElement | null> }) {
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => {
    let frame = 0;
    const check = () => { frame = 0; setShown(past()); };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(check); };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);
  const toTop = () => {
    // Reduced motion: there at once, with no glide.
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
    const to = header.current ?? document.getElementById("main");
    if (!to) return;
    if (!to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
    to.focus({ preventScroll: true });
  };
  return (
    // Hidden (and so out of the tab order) until she is a screen down; the CSS keeps it off where the header sticks.
    <div className="air-totop" data-shown={shown || undefined} inert={!shown}>
      <IconButton look="solid" label="Back to top" onClick={toTop}>
        <Icon name="arrow-up" className="size-4" />
      </IconButton>
    </div>
  );
}
