// What she types in. Look and motion: input.css. Inside a Field each takes its id, descriptions and invalid state.
import * as React from "react";
import { OTPInput, OTPInputGroup, OTPInputSlot } from "@ui-sdk/react/otp-input";
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input";
import { cn } from "@/index";
import { IconButton, Spinner } from "./button";
import { Icon } from "./icon";

type FieldLook = {
  /** 40px in the signed-in tools, 44px on a phone. */
  compact?: boolean;
  /** A lighter box for many fields in one card: a muted hairline edge and small corners, the ink edge while she types. */
  soft?: boolean;
  /** No edge, ground or ring of its own: what it sits in draws them, a card that is the field (`ui-bare`) or a box with its buttons (`ui-frame`). */
  bare?: boolean;
  /** Shown and copied but not changed here: a slug in use, an address from the account. */
  locked?: boolean;
};
const look = ({ compact, soft, bare, locked }: FieldLook, className?: string) => ({
  className: cn("twc-input", compact && "twc-input--sm", soft && "twc-input--soft", bare && "twc-input--bare", className),
  ...(locked && { readOnly: true, "data-locked": "" }),
});

/** Every one-line `<input>` that isn't a tick: text, email, number, date, time, colour. */
export function Input({ compact, soft, locked, className, ...rest }: FieldLook & React.ComponentProps<"input">) {
  return <input {...rest} {...look({ compact, soft, locked }, className)} />;
}

export function Textarea({ soft, bare, locked, className, ...rest }: Omit<FieldLook, "compact"> & React.ComponentProps<"textarea">) {
  return <textarea {...rest} {...look({ soft, bare, locked }, className)} />;
}

/**
 * A small whole number with a button either side of it; it can be typed too. `value` is the words in the box, so an empty
 * or a wrong one stays hers to put right, and the next press counts from `min`.
 */
export function Stepper({ value, onValue, min = 0, max = Infinity, disabled, className, ...rest }: {
  value: string; onValue: (value: string) => void; min?: number; max?: number;
} & Omit<React.ComponentProps<"input">, "value" | "onChange" | "type" | "min" | "max">) {
  const typed = value.trim() ? Number(value) : NaN;
  const at = Number.isFinite(typed) ? Math.trunc(typed) : min;
  const step = (by: 1 | -1, end: boolean) => ({
    disabled, "aria-disabled": end || undefined,
    onClick: end ? undefined : () => onValue(String(Math.min(max, Math.max(min, at + by)))),
  });
  return (
    <div className={cn("ui-stepper", className)}>
      <IconButton label="One fewer" {...step(-1, at <= min)}><Icon name="minus" className="size-4" /></IconButton>
      <input {...rest} type="number" inputMode="numeric" min={min} max={Number.isFinite(max) ? max : undefined} disabled={disabled} value={value} onChange={(e) => onValue(e.currentTarget.value)} />
      <IconButton label="One more" {...step(1, at >= max)}><Icon name="plus" className="size-4" /></IconButton>
    </div>
  );
}

const unbroken = (text: string) => text.replace(/\s*\n\s*/g, " ");

/**
 * A text box as tall as its words, so a long answer wraps on a phone instead of running out of sight in one line.
 * `oneLine` keeps line breaks out, as an input does: Enter presses the form's Save (unless `onKeyDown` prevents it) and
 * a pasted break becomes a space. The browser sizes it (`field-sizing`); where it can't yet (older iPhones), its height is measured as the words or the width change.
 */
export function GrowText({ oneLine, value, onText, onKeyDown, onPaste, className, ref, ...props }: {
  oneLine?: boolean; value: string; onText: (value: string) => void;
} & Omit<React.ComponentProps<"textarea">, "value" | "onChange">) {
  const box = React.useRef<HTMLTextAreaElement | null>(null);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined" || CSS.supports("field-sizing", "content")) return;
    let width = -1;
    const fit = () => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    };
    fit();
    const watch = new ResizeObserver(fit); // a turned phone, or a closed section opening
    watch.observe(el);
    return () => watch.disconnect();
  }, [value]);
  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    // 229: in Safari the Enter that confirms a typed candidate comes after the composition has ended.
    if (!oneLine || e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    // `elements`, not a search inside the form: a field or its Save can sit outside, tied on by `form`.
    [...(e.currentTarget.form?.elements ?? [])].find((el): el is HTMLButtonElement => el instanceof HTMLButtonElement && el.type === "submit")?.click();
  };
  /** Collapsed on the way in: the browser counts a paste's breaks and indents against `maxLength`, and would cut its end. */
  const paste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    onPaste?.(e);
    const text = e.clipboardData.getData("text/plain");
    if (!oneLine || e.defaultPrevented || !text.includes("\n")) return;
    // execCommand, deprecated as it is, is the one way to insert text that keeps undo, the caret and maxLength.
    if (typeof document.execCommand === "function" && document.execCommand("insertText", false, unbroken(text))) e.preventDefault();
  };
  return (
    <textarea ref={(el) => { box.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; }} rows={1} {...props} value={value} className={cn("resize-none [field-sizing:content]", className)}
      onKeyDown={keys} onPaste={paste}
      onChange={(e) => {
        const el = e.currentTarget, words = oneLine ? unbroken(el.value) : el.value;
        if (words !== el.value) {
          // Written here with the caret kept: left to React, the new value would send it to the end.
          const caret = unbroken(el.value.slice(0, el.selectionEnd)).length;
          el.value = words;
          el.setSelectionRange(caret, caret);
        }
        onText(words);
      }} />
  );
}

/** A `GrowText`'s classes as a field: the canvas pill on one line, a box with the same corners once its words wrap. */
export const growField = "twc-input air-grow";
/** A one-line text field that shows all of a long answer: the `<input>` pill (44px while it fits), growing by a line where an input would cut the text. */
export function LineField({ onValue, soft, bare, className, ...field }: Pick<FieldLook, "soft" | "bare"> & {
  onValue: (value: string) => void;
} & Omit<React.ComponentProps<typeof GrowText>, "onText" | "oneLine">) {
  return <GrowText {...field} oneLine onText={onValue} className={cn(growField, soft && "twc-input--soft", bare && "twc-input--bare", className)} />;
}

/**
 * A search box. Its clear button (and Escape) empties it and keeps her in it; with nothing to clear, Escape goes on to
 * whatever it sits in. Give it an `aria-label`, or a Field around it.
 */
export function SearchField({ value, onValue, busy, compact, soft, className, onKeyDown, ref, ...rest }: {
  value: string; onValue: (value: string) => void;
  /** Its results are on the way: the glass becomes a spinner. */
  busy?: boolean; compact?: boolean; soft?: boolean;
} & Omit<React.ComponentProps<"input">, "value" | "onChange" | "type">) {
  const input = React.useRef<HTMLInputElement | null>(null);
  const clear = () => { onValue(""); input.current?.focus(); };
  return (
    <div className={cn("ui-inset ui-search", className)}>
      <span className="ui-inset__lead" aria-hidden>{busy ? <Spinner /> : <Icon name="search" />}</span>
      <input
        type="search" enterKeyHint="search" autoComplete="off" {...rest} value={value} aria-busy={busy || undefined}
        ref={(el) => { input.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; }}
        {...look({ compact, soft })}
        onChange={(e) => onValue(e.currentTarget.value)}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.key !== "Escape" || e.defaultPrevented || !value) return;
          e.preventDefault(); e.stopPropagation(); clear(); // a dialog around it stays open
        }}
      />
      {value && <button type="button" className="ui-inset__btn" aria-label="Clear search" onClick={clear}><span><Icon name="x" /></span></button>}
    </div>
  );
}

/** An eye, and the slash that shuts it. */
const Eye = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="ui-eye">
    <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" /><circle cx="12" cy="12" r="2.75" /><path className="slash" pathLength={1} d="M4 20 20 4" />
  </svg>
);

/**
 * A password with a button that shows it. It hides again as its form is sent or the page is left, and says when Caps
 * Lock is on (ui-sdk's PasswordInput). `autoComplete` tells a password manager which one it is.
 */
export function PasswordField({ value, defaultValue, onValue, autoComplete = "current-password", name, required, disabled, readOnly, className, ...input }: {
  value?: string; defaultValue?: string; onValue?: (value: string) => void; autoComplete?: "current-password" | "new-password" | "off";
} & Omit<React.ComponentProps<"input">, "value" | "defaultValue" | "onChange" | "type" | "autoComplete" | "color">) {
  return (
    <PasswordInput
      {...(value !== undefined && { value })} {...(defaultValue !== undefined && { defaultValue })} onValueChange={(next) => onValue?.(next)}
      autoComplete={autoComplete} name={name} required={required} disabled={disabled} readOnly={readOnly} className={cn("ui-password", className)}
    >
      {(state) => (
        <>
          <div className="ui-inset">
            <PasswordInputControl {...input} className="twc-input" />
            <PasswordInputToggle className="ui-inset__btn" aria-label="Show password" title={state.visible ? "Hide password" : "Show password"}><span><Eye /></span></PasswordInputToggle>
          </div>
          {state.capsLock && <p role="status" className="ui-password__caps">Caps Lock is on.</p>}
        </>
      )}
    </PasswordInput>
  );
}

/** A one-time code, one square to a digit: typed, pasted or filled in by the phone. `onComplete` gets it when the last digit is in. */
export function CodeInput({ length = 6, value, defaultValue, onValue, onComplete, className, ...input }: {
  length?: number; value?: string; defaultValue?: string; onValue?: (value: string) => void; onComplete?: (value: string) => void; className?: string;
  id?: string; name?: string; autoFocus?: boolean; required?: boolean; disabled?: boolean;
  "aria-label"?: string; "aria-describedby"?: string; "aria-invalid"?: React.AriaAttributes["aria-invalid"];
}) {
  return (
    <OTPInput
      {...input} {...(value !== undefined && { value })} {...(defaultValue !== undefined && { defaultValue })} maxLength={length} textAlign="center"
      onValueChange={(next) => onValue?.(next)} onValueCommit={(code) => onComplete?.(code)} className={cn("ui-code", className)}
    >
      <OTPInputGroup className="contents">
        {Array.from({ length }, (_, i) => (
          <OTPInputSlot key={i} index={i} className="ui-code__cell">
            {(slot) => (slot.char ? <b key={slot.char}>{slot.char}</b> : slot.hasFakeCaret ? <span className="ui-code__caret" /> : null)}
          </OTPInputSlot>
        ))}
      </OTPInputGroup>
    </OTPInput>
  );
}
