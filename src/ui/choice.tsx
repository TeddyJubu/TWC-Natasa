// Choosing: a tick, a radio, a group of either, and the cards that lead to a page each. Look and motion: choice.css.
import * as React from "react";
import { Link, type LinkComponent } from "@tanstack/react-router";
import { cn } from "@/index";
import { Aside, FieldError, Optional } from "./field";

type BoxProps = Omit<React.ComponentProps<"input">, "type"> & {
  label: React.ReactNode;
  /** A quieter line under the label. */
  description?: React.ReactNode;
  error?: React.ReactNode;
  /** False where the form announces its errors itself (FieldError). */
  announce?: boolean;
  /** The signed-in tools' smaller one: an 18px box (20px on a phone) beside 13px words. */
  compact?: boolean;
};

const ids = (...each: unknown[]) => each.filter(Boolean).join(" ") || undefined;

function Box({ type, label, description, error, announce, compact, className, id, "aria-describedby": describedBy, ...props }: BoxProps & { type: "checkbox" | "radio" }) {
  const made = React.useId();
  const boxId = id ?? made;
  const errorId = `${boxId}-error`;
  const moreId = `${boxId}-more`;
  return (
    <div className="min-w-0">
      <label className={cn(compact ? "air-pick flex items-center gap-2 text-[13px]/[1.5]" : "twc-check", className)}>
        <input type={type} id={boxId} aria-invalid={error ? true : undefined} aria-describedby={ids(describedBy, description && moreId, error && errorId)} {...props} />
        <span className="max-w-[56ch]">{label}{description && <span id={moreId} aria-hidden className="ui-check__more">{description}</span>}</span>
      </label>
      <FieldError id={errorId} announce={announce} className="ui-check__error">{error}</FieldError>
    </div>
  );
}

/** One tick with its sentence. `indeterminate` is "some of them", for the tick over a list. */
export function Checkbox({ indeterminate, ref, ...props }: BoxProps & { indeterminate?: boolean }) {
  const box = React.useRef<HTMLInputElement | null>(null);
  React.useLayoutEffect(() => { if (box.current) box.current.indeterminate = !!indeterminate; }, [indeterminate, props.checked]);
  return <Box {...props} type="checkbox" ref={(el) => { box.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; }} />;
}
export const Radio = (props: BoxProps) => <Box {...props} type="radio" />;

export type Option = string | { value: string; label: string; description?: string; disabled?: boolean };
/** What a required group says while empty: a radio group takes exactly one. */
const emptyMessage = (type: "checkbox" | "radio") => (type === "radio" ? "Choose one option." : "Choose at least one option.");

export interface ChoicesProps {
  name: string;
  legend: React.ReactNode;
  options: Option[];
  type?: "checkbox" | "radio";
  /** `pills` for a word or two each; `rows`, one to a line, for sentences or answers with a description; `switch`, two or
   *  three short answers in equal parts of one track, under a heading that already asks (the legend is read out, not shown). */
  look?: "pills" | "rows" | "switch";
  /** Pills only: on a phone they share the line in equal parts, so none drops to a line of its own ("Going · Maybe · Can’t go"). */
  fills?: boolean;
  hint?: React.ReactNode;
  optional?: boolean;
  /** At least one must be checked before the form can submit. */
  required?: boolean;
  disabled?: boolean;
  defaultValue?: string;
  /** Every checked value, when the page holds them. */
  value?: string[];
  /** Every checked value, after each change. */
  onValueChange?: (values: string[]) => void;
  /** The form's own error for this group. `announce={false}` where a summary reads it out. */
  error?: React.ReactNode;
  announce?: boolean;
  className?: string;
}

/** A group of checkboxes or radios in a fieldset its question names. */
export function Choices({ name, legend, options, type = "checkbox", look = "pills", fills, hint, optional, required, disabled, defaultValue, value: held, onValueChange, error, announce = true, className, ...rest }: ChoicesProps & { [data: `data-${string}`]: string | undefined }) {
  const group = React.useRef<HTMLFieldSetElement>(null);
  const [invalid, setInvalid] = React.useState(false);
  const errorId = React.useId();
  const firstId = React.useId();
  // Native validation for "at least one": the message sits on the first box while none is checked,
  // so the browser blocks submit and focuses it; its `invalid` event shows the inline error.
  const syncValidity = () => {
    const boxes = [...(group.current?.querySelectorAll("input") ?? [])];
    const empty = !!required && !boxes.some((box) => box.checked);
    boxes.forEach((box, i) => box.setCustomValidity(empty && i === 0 ? emptyMessage(type) : ""));
    return boxes;
  };
  React.useLayoutEffect(() => void syncValidity());
  const onChange = () => {
    const checked = syncValidity().filter((box) => box.checked).map((box) => box.value);
    if (checked.length) setInvalid(false);
    onValueChange?.(checked);
  };
  const message = error || (invalid && required ? emptyMessage(type) : undefined);
  return (
    <fieldset ref={group} {...rest} disabled={disabled} data-required={required || undefined} aria-describedby={message ? errorId : undefined} className={cn("ui-choices min-w-0", className)}>
      <legend className={look === "switch" ? "sr-only" : "twc-label"}>{legend}{optional && <Optional />}{hint && <Aside>{hint}</Aside>}</legend>
      <div className={look === "rows" ? "ui-choices__rows" : cn("ui-choices__pills", fills && "ui-choices__pills--fills", look === "switch" && "ui-choices__pills--switch")}>
        {options.map((option, i) => {
          const { value, label, description, disabled: off } = typeof option === "string" ? { value: option, label: option, description: undefined, disabled: undefined } : option;
          return (
            <label key={value} className={look === "rows" ? "twc-check" : "twc-choice"}>
              <input
                id={i === 0 ? firstId : undefined} type={type} name={name} value={value} disabled={off}
                {...(held ? { checked: held.includes(value) } : { defaultChecked: defaultValue === value })}
                aria-invalid={message ? true : undefined}
                aria-describedby={ids(description && `${firstId}-${i}`, message && (i === 0 || error) && errorId)}
                onInvalid={i === 0 && required ? () => setInvalid(true) : undefined}
                onChange={onChange}
              />
              {look === "rows" ? <span>{label}{description && <span id={`${firstId}-${i}`} aria-hidden className="ui-check__more">{description}</span>}</span> : label}
            </label>
          );
        })}
      </div>
      {/* A form with an error summary announces there; an inline alert too would read every error twice. */}
      <FieldError id={errorId} announce={error ? announce : true}>{message}</FieldError>
    </fieldset>
  );
}

/** A pill that stays pressed: one filter of a page's list (`aria-pressed`). `caps` is the public calendar's small capitals. */
export function ChoiceButton({ pressed, caps, className, type = "button", ...rest }: { pressed: boolean; caps?: boolean } & React.ComponentProps<"button">) {
  return <button {...rest} type={type} aria-pressed={pressed} className={cn("twc-choice", caps && "twc-choice--filter", className)} />;
}

/** Choices that are pages, as colour fields side by side, or one under another (`columns={1}`, with each card's `look="band"`). */
export const ChoiceCards = ({ columns = 2, className, children, ...rest }: { columns?: 1 | 2 | 3 } & React.ComponentProps<"ul">) =>
  <ul {...rest} className={cn("grid", columns === 3 ? "sm:grid-cols-3" : columns === 2 && "sm:grid-cols-2", className)}>{children}</ul>;

type CardLook = {
  /** Its colour field: a `twc-c-*` class. */
  tone?: string;
  /** Its place in the list, from 0: printed "01". */
  index: number;
  name: string;
  /** `band`: a low full-width row, its number beside its name, for a longer list. */
  look?: "card" | "band";
  className?: string;
  /** What it means, a line or two. */
  children?: React.ReactNode;
};
/** One of them: a link, so it works before the page's script has loaded. Typed as the router's `Link`. */
export const ChoiceCard = (({ tone = "twc-c-stone", index, name, look = "card", className, children, ...rest }: CardLook & Record<string, unknown>) => {
  const last = name.lastIndexOf(" ") + 1;
  return (
    <li className="flex">
      <Link {...(rest as React.ComponentProps<typeof Link>)} className={cn("twc-farea", look === "band" && "twc-farea--band", tone, className)}>
        <span aria-hidden className="twc-fmono">{String(index + 1).padStart(2, "0")}</span>
        <span className="flex flex-col gap-3">
          <span className="twc-farea__name">
            {/* Held to the last word: the arrow never drops to a line of its own. */}
            {name.slice(0, last)}<span className="whitespace-nowrap">{name.slice(last)}{"\u00a0"}<span className="twc-arrow inline-block" aria-hidden>→</span></span>
          </span>
          {children}
        </span>
      </Link>
    </li>
  );
}) as unknown as LinkComponent<(props: CardLook & Omit<React.ComponentProps<"a">, "children">) => React.ReactNode>;
/** A card's line of text. */
export const ChoiceText = ({ children }: { children: React.ReactNode }) => <span className="twc-farea__text">{children}</span>;
