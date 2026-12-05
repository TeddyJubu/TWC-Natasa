// The state behind ErrorSummary: which errors a short form shows, and moving to a field from the summary.
import * as React from "react";
import { collectErrors, fieldErrorsFrom, type FieldError } from "./form-state";

/** Moves to a field from the error summary, centred so the sticky bars can't cover it. */
export function focusField(id: string) {
  const field = document.getElementById(id);
  if (!field) return;
  field.focus({ preventScroll: true });
  (field.closest("[data-question], .twc-check") ?? field).scrollIntoView?.({ block: "center" });
}

/**
 * A short form's errors: `report` shows the browser's own problems with the fields, or else the shared check's
 * (keyed by field name), and moves focus to the summary; an edit clears that field's error until the next submit.
 */
export function useFormErrors() {
  const [errors, setErrors] = React.useState<FieldError[]>([]);
  const [attempt, setAttempt] = React.useState(0);
  const summary = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (attempt) summary.current?.focus();
  }, [attempt]);
  const byField = React.useMemo(() => new Map(errors.map((error) => [error.key, error.message])), [errors]);
  /** True when there is nothing to fix. */
  const report = (form: HTMLFormElement, checked: Record<string, string> = {}) => {
    const native = collectErrors(form);
    const found = native.length ? native : fieldErrorsFrom(form, checked);
    setErrors(found);
    if (found.length) setAttempt((n) => n + 1);
    return found.length === 0;
  };
  const onEdit = (event: React.FormEvent<HTMLFormElement>) => {
    const name = (event.target as HTMLInputElement).name;
    if (!name) return;
    setErrors((current) => {
      const next = current.filter((error) => error.key !== name && !error.key.startsWith(`${name}:`));
      return next.length === current.length ? current : next;
    });
  };
  return { errors, byField, summary, report, onEdit };
}
