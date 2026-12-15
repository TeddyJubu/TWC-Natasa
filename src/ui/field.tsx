// Field: a control's name, hint, counter and error, wired to it. Look and motion: field.css.
import * as React from "react";
import { cn } from "@/index";

/** What Field hands its control. Spread it on anything that takes an input's attributes. */
export type FieldControl = { id: string; "aria-describedby"?: string; "aria-invalid"?: true; required?: boolean };
type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: React.AriaAttributes["aria-invalid"]; required?: boolean };

/**
 * A quiet word or two after a question. The space before it is a real one, widened, not a margin: it keeps a screen
 * reader's name "Anything else? Optional", lets the line break there, and leaves nothing behind on the new line.
 */
export const Aside = ({ children }: { children: React.ReactNode }) => <><span className="[word-spacing:4px]">{" "}</span><span className="ui-aside">{children}</span></>;
export const Optional = () => <Aside>Optional</Aside>;

/**
 * An error's line: it opens under its field, is announced, and stays while it closes. Where a form lists its errors in a
 * summary that announces them, or moves focus to the field, `announce={false}` keeps it from being read twice.
 */
export function FieldError({ id, announce = true, className, children }: { id?: string; announce?: boolean; className?: string; children?: React.ReactNode }) {
  const line = React.useRef<HTMLDivElement>(null);
  const [last, setLast] = React.useState<React.ReactNode>(children);
  const open = children !== undefined && children !== null && children !== false && children !== "";
  if (open && children !== last) setLast(children);
  const leaving = !open && !!last;
  React.useLayoutEffect(() => {
    if (!leaving) return undefined;
    let here = true;
    const gone = () => { if (here) setLast(undefined); };
    const closing = line.current?.getAnimations?.({ subtree: true }) ?? [];
    if (!closing.length) gone(); // reduced motion, or a browser that animates nothing
    else void Promise.allSettled(closing.map((a) => a.finished)).then(gone);
    return () => { here = false; };
  }, [leaving]);
  if (!open && !leaving) return null;
  return (
    <div ref={line} className={cn("ui-line", className)} data-leaving={leaving || undefined} aria-hidden={leaving || undefined}>
      <div><p id={leaving ? undefined : id} role={announce && !leaving ? "alert" : undefined} className="twc-error">{open ? children : last}</p></div>
    </div>
  );
}

const NEAR = 0.1;
/**
 * "120 of 600 characters". Near the limit and at it the number changes, and a screen reader hears it once each time,
 * never on every key.
 */
export function Counter({ id, count, max, className }: { id?: string; count: number; max: number; className?: string }) {
  const left = max - count;
  const at = left < 0 ? "over" : left === 0 ? "full" : left <= max * NEAR ? "near" : undefined;
  return (
    <span className={cn("ui-counter", className)} data-at={at}>
      <span id={id}>{count} of {max} characters</span>
      <span role="status" className="sr-only">
        {at === "near" ? `Under ${Math.floor(max * NEAR) + 1} characters left.` : at === "full" ? "No characters left." : at === "over" ? "Over the limit." : ""}
      </span>
    </span>
  );
}

export type FieldProps = Omit<React.ComponentProps<"div">, "children" | "id"> & {
  /** The control's id; one is made when it is left out. */
  id?: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  /** Says "Optional" after the name. */
  optional?: boolean;
  /** Marks the name with a star and makes the control `required`. */
  required?: boolean;
  /** Beside the name, at the line's end: "Forgot password?". */
  aside?: React.ReactNode;
  /** With `max`, how many characters are in: "120 of 600 characters". */
  count?: number;
  max?: number;
  /** False where the form announces its errors itself (FieldError). */
  announce?: boolean;
  /** One control, given its id and descriptions; or a function that takes them, when the control sits inside something. */
  children: React.ReactElement<ControlProps> | ((control: FieldControl) => React.ReactNode);
};

export function Field({ id, label, hint, error, optional, required, aside, count, max, announce, className, children, ...rest }: FieldProps) {
  const made = React.useId();
  const controlId = id ?? (typeof children === "function" ? undefined : children.props.id) ?? made;
  const counts = count !== undefined && max !== undefined;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const countId = counts ? `${controlId}-count` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const own = typeof children === "function" ? undefined : children.props;
  const control: FieldControl = {
    id: controlId,
    "aria-describedby": [own?.["aria-describedby"], hintId, countId, errorId].filter(Boolean).join(" ") || undefined,
    ...(error ? { "aria-invalid": true as const } : {}),
    ...(required ? { required } : {}),
  };
  const name = <label htmlFor={controlId} className={aside ? "twc-label" : undefined}>{label}{required && <span aria-hidden> *</span>}{optional && <Optional />}</label>;
  const hintLine = hint ? <span id={hintId} className="twc-hint">{hint}</span> : null;
  return (
    <div className={cn("twc-field", className)} {...rest}>
      {aside ? <div className="ui-field__head">{name}{aside}</div> : name}
      {typeof children === "function" ? children(control) : React.cloneElement(children, control)}
      {counts ? <div className="ui-field__foot">{hintLine}<Counter id={countId} count={count} max={max} /></div> : hintLine}
      <FieldError id={errorId} announce={announce}>{error}</FieldError>
    </div>
  );
}
