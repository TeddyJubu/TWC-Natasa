// What a form says besides its questions: notices, the answers to fix, how far she is, its sections and its last row.
// Look and motion: form.css.
import * as React from "react";
import { cn } from "@/index";

/**
 * A boxed notice. `mint` is good news, `danger` a refusal. One that answers what she just did is given its `role`
 * ("status", or "alert" for a refusal), so it is announced, and it moves as it arrives.
 */
export function Notice({ title, heading: Heading = "h3", eyebrow, tone, className, children, ...props }: Omit<React.ComponentProps<"aside">, "title"> & {
  title?: React.ReactNode; heading?: "h2" | "h3" | "p"; eyebrow?: string; tone?: "mint" | "danger";
}) {
  return (
    <aside className={cn("twc-notice", tone && `twc-notice--${tone}`, className)} {...props}>
      {eyebrow && <span className="twc-eyebrow text-sb-ink">{eyebrow}</span>}
      {title && <Heading className="twc-notice__title">{title}</Heading>}
      <div className="ui-notice__body">{children}</div>
    </aside>
  );
}

/** A form's one-line failure, announced, its words in wine: "That email and password don’t match." */
export function FormAlert({ className, ...props }: React.ComponentProps<"p">) {
  return <p role="alert" {...props} className={cn("twc-notice twc-notice--danger ui-notice--words", className)} />;
}

/** True once `value` has changed, so a thing that marks its changes keeps still as the page opens. */
const useMoved = (value: number) => { const [start] = React.useState(value); return value !== start || undefined; };

/** A number that ticks when it changes. */
export function Count({ children }: { children: number }) {
  return <span key={children} data-moved={useMoved(children)} className="ui-count">{children}</span>;
}

export type SummaryError = { key: string; question: React.ReactNode; message: React.ReactNode; /** The control to go to. */ targetId?: string };
/** Every answer to fix, each a link to its field. The form moves focus here as it is refused (`ref`); `onGo` moves to a field. */
export function ErrorSummary({ errors, onGo, ref, id, className }: { errors: SummaryError[]; onGo: (targetId: string) => void; ref?: React.Ref<HTMLElement>; id?: string; className?: string }) {
  if (!errors.length) return null;
  return (
    <Notice ref={ref} id={id} tabIndex={-1} role="alert" tone="danger" title={<>Please fix <Count>{errors.length}</Count> {errors.length === 1 ? "answer" : "answers"} before sending</>} className={className ?? "scroll-mt-28 outline-none"}>
      <ul className="ui-summary">
        {errors.map(({ key, question, message, targetId }) => (
          <li key={key}>
            {targetId ? <a href={`#${targetId}`} className="twc-hit" onClick={(event) => { event.preventDefault(); onGo(targetId); }}>{question}</a> : <span>{question}</span>}
            <small>{message}</small>
          </li>
        ))}
      </ul>
    </Notice>
  );
}

/**
 * A long form's bar under the site's header: which step of how many, what is done (`count`), and a bar for each step that
 * fills as she reaches it. `fix` is the link to the answers to fix; on a phone it takes the count's place.
 */
export function StepProgress({ steps, step, label, count, fix }: {
  steps: string[];
  /** The current one, from 1. */
  step: number;
  /** Names the list: "Application sections". */
  label: string;
  count?: React.ReactNode;
  fix?: { count: number; href: string; onClick: () => void };
}) {
  const name = steps[step - 1];
  const moved = useMoved(step);
  return (
    <div className="twc-fprogress">
      {/* One line on phones whatever the section, so the sticky bar never changes height under her: the section's name goes
          below 375px, and the count gives way to the answers to fix. */}
      <div className="flex min-h-6 items-center justify-between gap-x-4 gap-y-1 sm:flex-wrap">
        <p aria-hidden className="twc-fmono flex min-w-0 gap-4">
          <span className="whitespace-nowrap">Step {String(step).padStart(2, "0")} of {steps.length}</span>
          <span className="truncate text-sb-muted max-[374px]:hidden"><span key={step} data-moved={moved} className="ui-steps__name">{name}</span></span>
        </p>
        <span className="sr-only" aria-live="polite">{`Step ${step} of ${steps.length}: ${name}`}</span>
        <div className="flex shrink-0 items-center gap-4">
          {/* Not a live region: read on the way past, never announced on every keystroke. */}
          {count && <p className={cn("twc-fmono whitespace-nowrap", fix && "max-sm:hidden")}>{count}</p>}
          {fix && (
            <a href={fix.href} onClick={(event) => { event.preventDefault(); fix.onClick(); }} className="twc-hit text-[13px] font-medium text-sb-danger underline underline-offset-2">
              <Count>{fix.count}</Count> to fix
            </a>
          )}
        </div>
      </div>
      <ol aria-label={label} className="ui-steps">
        {steps.map((each, i) => (
          <li key={each} aria-current={i + 1 === step ? "step" : undefined} data-reached={i < step || undefined}><span className="sr-only">{i + 1}. {each}</span></li>
        ))}
      </ol>
    </div>
  );
}

/**
 * One numbered form section on an ink rule: number, heading and words beside its questions from 1100px. Its visible
 * heading names the fieldset, so the title is announced once.
 */
export function FormSection({ index, title, description, children }: { index: string; title: React.ReactNode; description?: React.ReactNode; children: React.ReactNode }) {
  const headingId = React.useId();
  return (
    <fieldset aria-labelledby={headingId} data-step={index} className="twc-fsec">
      <div className="twc-fsec__head">
        <span className="twc-index">{index}</span>
        <h2 id={headingId} className="twc-fsec__title">{title}</h2>
        {description && <p className="twc-fsec__desc">{description}</p>}
      </div>
      <div className="twc-fsec__body">{children}</div>
    </fieldset>
  );
}

/** A form's last row: its buttons, how the save went (announced), and a line of small print under them. */
export function FormActions({ status, note, className, children }: { status?: string; note?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("ui-actions", className)}>
      {children}
      {/* Always in the page (hidden while empty, not removed), so a reader hears "Saved." when it comes. */}
      <p role="status" className={cn("ui-actions__status", !status && "sr-only")}>{status && <span key={status}>{status}</span>}</p>
      {note && <p className="ui-actions__note">{note}</p>}
    </div>
  );
}
