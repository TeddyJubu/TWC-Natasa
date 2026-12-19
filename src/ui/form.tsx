// What a form says besides its questions: its one-line failure, the answers to fix, how far she is, its sections and its last row.
// Look and motion: form.css.
import * as React from "react";
import { cn } from "@/index";
import { Changing } from "./change";
import { Notice } from "./notice";
import { Steps, type StepLink } from "./steps";

/** A form's one-line failure, announced, its words in wine: "That email and password don’t match." */
export function FormAlert({ className, ...props }: Omit<React.ComponentProps<typeof Notice>, "tone" | "title" | "icon" | "action" | "onDismiss">) {
  return <Notice {...props} tone="danger" className={cn("ui-notice--words", className)} />;
}

export type SummaryError = { key: string; question: React.ReactNode; message: React.ReactNode; /** The control to go to. */ targetId?: string };
/** Every answer to fix, each a link to its field. The form moves focus here as it is refused (`ref`); `onGo` moves to a field. */
export function ErrorSummary({ errors, onGo, ref, id, className }: { errors: SummaryError[]; onGo: (targetId: string) => void; ref?: React.Ref<HTMLDivElement>; id?: string; className?: string }) {
  if (!errors.length) return null;
  return (
    <Notice ref={ref} id={id} tabIndex={-1} role="alert" tone="danger" titleAs="h3" title={<>Please fix <Changing value={errors.length} roll>{errors.length}</Changing> {errors.length === 1 ? "answer" : "answers"} before sending</>} className={className ?? "scroll-mt-28 outline-none"}>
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
export function StepProgress({ steps, step, label, unit = "Step", go, count, fix }: {
  steps: string[];
  /** The current one, from 1. */
  step: number;
  /** Names the list: "Application sections". */
  label: string;
  /** What one is called, where the page has other steps of its own: "Section". */
  unit?: string;
  /** Makes each step's name a link to it (from 1101px). */
  go?: StepLink;
  count?: React.ReactNode;
  fix?: { count: number; href: string; onClick: () => void };
}) {
  const name = steps[step - 1];
  return (
    <div className="twc-fprogress">
      {/* One line on phones whatever the section, so the sticky bar never changes height under her: the section's name goes
          below 375px, and the count gives way to the answers to fix. */}
      <div className="flex min-h-6 items-center justify-between gap-x-4 gap-y-1 sm:flex-wrap">
        <p aria-hidden className="twc-fmono flex min-w-0 gap-4">
          <span className="whitespace-nowrap">{unit} {String(step).padStart(2, "0")} of {steps.length}</span>
          <span className="truncate text-sb-muted max-[374px]:hidden"><Changing value={step}>{name}</Changing></span>
        </p>
        <span className="sr-only" aria-live="polite">{`${unit} ${step} of ${steps.length}: ${name}`}</span>
        <div className="flex shrink-0 items-center gap-4">
          {/* Not a live region: read on the way past, never announced on every keystroke. */}
          {count && <p className={cn("twc-fmono whitespace-nowrap", fix && "max-sm:hidden")}>{count}</p>}
          {fix && (
            <a href={fix.href} onClick={(event) => { event.preventDefault(); fix.onClick(); }} className="twc-hit text-[13px] font-medium text-sb-danger underline underline-offset-2">
              <Changing value={fix.count} roll>{fix.count}</Changing> to fix
            </a>
          )}
        </div>
      </div>
      <Steps label={label} names={steps} step={step} go={go} className="mt-2" />
    </div>
  );
}

/**
 * One numbered form section on an ink rule: number, heading and words beside its questions from 1100px. Its visible
 * heading names the fieldset, so the title is announced once.
 */
export function FormSection({ id, index, title, description, children }: { /** Somewhere a StepProgress can go to. */ id?: string; index: string; title: React.ReactNode; description?: React.ReactNode; children: React.ReactNode }) {
  const headingId = React.useId();
  return (
    <fieldset id={id} tabIndex={id ? -1 : undefined} aria-labelledby={headingId} data-step={index} className="twc-fsec">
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
