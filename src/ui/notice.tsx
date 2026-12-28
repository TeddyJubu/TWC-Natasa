// Notice and LoadError: what the page has to tell her, and a read that failed. Look: notice.css.
import * as React from "react";
import { cn } from "@/index";
import { isSignedOut } from "@/app/refusal";
import { Button, IconButton } from "./button";
import { ButtonAnchor } from "./link";
import { Icon, type IconName } from "./icon";

/** `info` is stone, `ok` lime (it worked), `pending` butter (it waits on someone: a draft to publish, a spot to fill),
 *  `danger` ringed in wine (it didn't, or it can't). */
export type NoticeTone = "info" | "ok" | "pending" | "danger";
const TONE: Record<NoticeTone, string> = { info: "", ok: "twc-notice--mint", pending: "twc-notice--pending", danger: "twc-notice--danger" };

/**
 * A boxed message where the thing it is about is. `danger` is announced at once, `ok` and `pending` when the reader
 * pauses; give `role` to say otherwise (`role="alert"` for a `pending` that interrupts her). One that appears eases in. `title` names it, `action` ends it, `onDismiss` adds a close.
 */
export function Notice({ tone = "info", title, titleAs: Title = "p", icon, action, onDismiss, className, children, role = tone === "danger" ? "alert" : tone === "info" ? undefined : "status", ...rest }: {
  tone?: NoticeTone; title?: React.ReactNode; titleAs?: "p" | "h2" | "h3"; icon?: IconName; action?: React.ReactNode; onDismiss?: () => void;
} & Omit<React.ComponentProps<"div">, "title">) {
  const body = <>{title !== undefined && <Title className="twc-notice__title">{title}</Title>}{children}</>;
  const row = icon || action || onDismiss;
  return (
    <div {...rest} role={role} className={cn("twc-notice", TONE[tone], row && "twc-notice--row", className)}>
      {icon && <Icon name={icon} className="twc-notice__icon" />}
      {row ? <div className="twc-notice__body">{body}</div> : body}
      {action}
      {onDismiss && <IconButton label="Dismiss" look="plain" lean="turn" onClick={onDismiss} className="twc-notice__x"><Icon name="x" /></IconButton>}
    </div>
  );
}

/**
 * A read that failed, with "Try again". Give `onRetry` the read's promise (`() => query.refetch()`): the button works
 * until it settles, so a press is always answered, even when it fails again. Give `error` too: refused because her
 * session has ended, it says so and offers Log in, since trying again can't work.
 */
export function LoadError({ message, error, onRetry, className }: { message: string; error?: unknown; onRetry?: () => unknown; className?: string }) {
  const [trying, setTrying] = React.useState(false);
  const retry = () => {
    const done = () => setTrying(false);
    setTrying(true);
    void Promise.resolve(onRetry?.()).then(done, done);
  };
  if (isSignedOut(error)) {
    // A whole page load, so the session is read afresh.
    return (
      <Notice icon="circle-alert" className={cn("ui-load-error", className)}
        action={<ButtonAnchor variant="outline" size="compact" href={`/auth?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}>Log in</ButtonAnchor>}>
        <p role="alert">You’ve been signed out.</p>
      </Notice>
    );
  }
  return (
    <Notice icon="circle-alert" className={cn("ui-load-error", className)}
      action={onRetry && <Button variant="outline" size="compact" busy={trying} busyLabel="Trying…" onClick={retry}>Try again</Button>}>
      <p role="alert">{message}</p>{/* the words alone: the button's "Trying…" isn't read as a new alert */}
    </Notice>
  );
}
