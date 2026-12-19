import * as React from "react";
import { StepProgress } from "@/ui";
import { countRequired, sectionId, type RequiredCount } from "./form-state";

const STEPS = ["About", "Work", "Community", "Events", "Contact", "Guidelines", "Finish"];

/** Focus goes too, so the keyboard and a screen reader go on from there. */
const GO = {
  href: (step: number) => `#${sectionId(step)}`,
  onGo: (step: number) => {
    const section = document.getElementById(sectionId(step));
    section?.focus({ preventScroll: true });
    section?.scrollIntoView();
  },
};

/** The section number printed at the start of a `Section`'s index, e.g. 3 for "03 — Community connections". */
const stepOf = (el: Element | null) => Number.parseInt(el?.closest<HTMLElement>("[data-step]")?.dataset.step ?? "", 10) || null;

/** "12 of 19 required answered": what is done, not where she has scrolled to ("12 of 19 answered" on a phone). */
const CountText = ({ answered, required }: RequiredCount) => (
  <>{answered === required ? "All " : `${answered} of `}{required} <span className="max-sm:hidden">required </span>answered</>
);

/**
 * Follows the section at about a third of the way down the screen, and the focused field for keyboard and screen-reader
 * users, by the printed section numbers; beside it, how many of the required answers are in.
 */
export function ApplicationProgress({ form, errorCount, onShowErrors }: {
  form: React.RefObject<HTMLFormElement | null>;
  errorCount: number;
  onShowErrors: () => void;
}) {
  const [step, setStep] = React.useState(1);
  // Null until the browser has the form, so the server's HTML matches.
  const [count, setCount] = React.useState<RequiredCount | null>(null);
  const recount = React.useCallback(() => {
    const root = form.current;
    if (!root) return;
    const next = countRequired(root);
    setCount((current) => (current?.answered === next.answered && current.required === next.required ? current : next));
  }, [form]);

  // After every render, a frame later: a restored draft, a prefill or a follow-up that just opened is in place by then.
  React.useEffect(() => {
    const frame = requestAnimationFrame(recount);
    return () => cancelAnimationFrame(frame);
  });

  React.useEffect(() => {
    const root = form.current;
    if (!root) return;
    const onFocus = (event: FocusEvent) => {
      const next = stepOf(event.target as Element);
      if (next) setStep(next);
    };
    root.addEventListener("focusin", onFocus);
    // Typing, ticking and choosing: each answer counts as it is given.
    root.addEventListener("input", recount);
    root.addEventListener("change", recount);
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      const next = stepOf(entries.find((entry) => entry.isIntersecting)?.target ?? null);
      if (next) setStep(next);
    }, { rootMargin: "-35% 0px -65% 0px" });
    root.querySelectorAll("[data-step]").forEach((section) => observer?.observe(section));
    return () => {
      root.removeEventListener("focusin", onFocus);
      root.removeEventListener("input", recount);
      root.removeEventListener("change", recount);
      observer?.disconnect();
    };
  }, [form, recount]);

  return (
    <StepProgress
      steps={STEPS} step={step} label="Application sections" unit="Section" go={GO} count={count && <CountText {...count} />}
      fix={errorCount > 0 ? { count: errorCount, href: "#application-errors", onClick: onShowErrors } : undefined}
    />
  );
}
