// Back to top on the members' pages (UX audit NAV-06; owner's decision, 2026-12-16: "back-to-top button"; DESIGN.md
// "Internal tools"). Below 1101px the member header scrolls away with the page, so once she is a screen down a small ink
// disc in the window's corner takes her back to it, and focus to the header, where the bell and her account menu are
// the next stops. It never covers a control: it is gone while she edits (a field focused, a save bar open; CSS), and
// once the page comes to rest with a control under its corner it steps aside until she scrolls on (the re-check: it sat
// on the end of fields, selects and the lexicon's rows). Look and place: `.air-totop` in twc-app.css.
import * as React from "react";
import { Icon, IconButton } from "@/ui";

/** How far down she must be before it shows: one screen. */
const past = () => window.scrollY > window.innerHeight;

/** How long the page must have stopped scrolling before it decides what lies under the corner. */
export const SETTLE_MS = 150;

/** What she could press or type in: a control under the corner keeps the disc away. */
const CONTROL = "a[href], button, input, select, textarea, summary, label, [role='button'], [role='link'], [role='checkbox'], [role='radio'], [role='switch'], [role='tab'], [role='combobox'], [contenteditable]:not([contenteditable='false']), [tabindex]:not([tabindex='-1'])";

/** Whether a control of the page lies under the disc's place, at its middle or near any corner (the disc itself aside). */
function coversControl(box: HTMLElement) {
  if (typeof document.elementsFromPoint !== "function") return false;
  const r = box.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const points = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 3, r.top + 3], [r.right - 3, r.top + 3], [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3]] as const;
  return points.some(([x, y]) => !!document.elementsFromPoint(x, y).find((el) => !box.contains(el))?.closest(CONTROL));
}

export function BackToTop({ header }: { header: React.RefObject<HTMLElement | null> }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => {
    let frame = 0;
    let settle = 0;
    // Back near the top it goes at once; whether it shows is decided once the page is still, so it never blinks on and
    // off as rows pass under it.
    const check = () => { frame = 0; if (!past()) setShown(false); };
    const decide = () => { setShown(past() && !(box.current && coversControl(box.current))); };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
      window.clearTimeout(settle);
      settle = window.setTimeout(decide, SETTLE_MS);
    };
    decide();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(settle);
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
    <div ref={box} className="air-totop" data-shown={shown || undefined} inert={!shown}>
      <IconButton look="solid" label="Back to top" onClick={toTop}>
        <Icon name="arrow-up" className="size-4" />
      </IconButton>
    </div>
  );
}
