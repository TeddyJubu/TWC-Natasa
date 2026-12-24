// Dialog, ConfirmDialog and the parts they are made of. Look and motion: dialog.css. Behaviour (the page behind inert,
// focus in and back, Escape, a press outside) is ui-sdk's.
import * as React from "react";
import {
  AlertDialog as AlertRoot, AlertDialogClose as AlertClose, AlertDialogContent as AlertContent, AlertDialogDescription as AlertDescription, AlertDialogTitle as AlertTitle,
  type createConfirm,
} from "@ui-sdk/react/alert-dialog";
import {
  Dialog as DialogRoot, DialogClose as PlainClose, DialogContent as PlainContent, DialogDescription as PlainDescription, DialogTitle as PlainTitle,
} from "@ui-sdk/react/dialog";
import { cn } from "@/index";
import { Button, IconButton } from "./button";
import { buttonClass, type ButtonLook } from "./button-class";
import { Icon } from "./icon";

const Alert = React.createContext(false);
/** Its work is running, so nothing in it closes it. */
const Busy = React.createContext(false);
const Presence = React.createContext<{ open: boolean; gone: () => void } | null>(null);

/**
 * Keeps a dialog on the page until it has finished closing, for one that is drawn only while there is something to show:
 * `<DialogPresence when={asking}>{(month) => <AskDialog month={month} … />}</DialogPresence>`. The dialog inside leaves
 * `open` out. It keeps the last value while it closes, and starts afresh the next time it opens.
 */
export function DialogPresence<T>({ when, children }: { when: T | null | undefined | false; children: (value: T) => React.ReactNode }) {
  const open = when !== null && when !== undefined && when !== false;
  const [shown, setShown] = React.useState<{ value: T; turn: number; open: boolean } | null>(open ? { value: when, turn: 0, open } : null);
  if (open && (!shown?.open || shown.value !== when)) setShown({ value: when, turn: (shown?.turn ?? 0) + (shown?.open ? 0 : 1), open });
  if (!open && shown?.open) setShown({ ...shown, open });
  const gone = React.useCallback(() => setShown((s) => (s?.open ? s : null)), []);
  const presence = React.useMemo(() => ({ open, gone }), [open, gone]);
  return shown && <Presence.Provider key={shown.turn} value={presence}>{children(shown.value)}</Presence.Provider>;
}

type Controller<P> = ReturnType<typeof createConfirm<P>>["controller"];
export type DialogShellProps<P = unknown> = {
  open?: boolean;
  /** It wants to close: Escape, a press outside, or a close button. */
  onClose?: () => void;
  /** `sm` asks a question (440px), `md` holds a form (560px), `lg` a profile (672px), `xl` an editor beside its preview (960px); `bare` is the whole window with no sheet, for a card that is its own. */
  size?: "sm" | "md" | "lg" | "xl" | "bare";
  /** A question that needs an answer: focus starts on its first close button, the safe answer. */
  alert?: boolean;
  /** Its accessible name, when it has no `title`. */
  label?: string;
  closeOnOutsidePress?: boolean;
  /** `false` refuses Escape and a press outside, and calls `onDismissAttempt` instead. */
  dismissible?: boolean;
  onDismissAttempt?: () => void;
  initialFocus?: React.ComponentProps<typeof PlainContent>["initialFocus"];
  /** Where focus goes as it closes, when that isn't back to what had it before (that control may have gone meanwhile). */
  finalFocus?: React.ComponentProps<typeof PlainContent>["finalFocus"];
  /** Where it is put in the page: out of a form it would nest another in. */
  container?: Element | null;
  ref?: React.Ref<HTMLDivElement>;
  /** An `alert` opened from anywhere (`ConfirmHost`); `children` then reads what it was opened with. */
  controller?: Controller<P>;
  children?: React.ReactNode | ((payload: P | undefined) => React.ReactNode);
};

/** The sheet itself: where it sits, its edge, the dimmed page and how it comes and goes. `Dialog` fills it. */
export function DialogShell<P = unknown>({
  open = true, onClose, size = "md", alert = false, label, closeOnOutsidePress, dismissible, onDismissAttempt, initialFocus, finalFocus, container, ref, controller, children,
}: DialogShellProps<P>) {
  const presence = React.useContext(Presence);
  const shown = open && (presence?.open ?? true);
  const root = {
    onOpenChange: (next: boolean) => { if (!next) onClose?.(); },
    onOpenChangeComplete: (next: boolean) => { if (!next) presence?.gone(); },
    dismissible, onDismissAttempt, container,
  };
  const fill = (state: { payload?: unknown }) => {
    const inside = typeof children === "function" ? children(state.payload as P | undefined) : children;
    return (
      <Alert.Provider value={alert}><Presence.Provider value={null}>
        {/* The bare one covers the window, so a press beside the card lands here and not on the page's dimming. */}
        {size === "bare" ? <div className="ui-dialog__center" onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>{inside}</div> : inside}
      </Presence.Provider></Alert.Provider>
    );
  };
  const content = { ref, initialFocus, finalFocus, "aria-label": label, className: cn("ui-dialog", `ui-dialog--${size}`) };
  return alert
    ? <AlertRoot {...root} {...(controller ? { controller } : { open: shown })}><AlertContent {...content}>{fill}</AlertContent></AlertRoot>
    : <DialogRoot {...root} open={shown} closeOnOutsidePress={closeOnOutsidePress}><PlainContent {...content}>{fill}</PlainContent></DialogRoot>;
}

export type DialogFrameProps = {
  title: React.ReactNode;
  /** The dialog's name for a screen reader, when the title alone says too little ("Ines Moreau, member profile"). */
  label?: string;
  /** A line under the title; it scrolls with the body and is read out with the title. */
  description?: React.ReactNode;
  /** Why it didn't work, read out at once, in view over the buttons however long the body is. */
  error?: React.ReactNode;
  /** The buttons, at the foot and always in view. */
  footer?: React.ReactNode;
  /** The name of the cross in its corner; `false` leaves the cross out. A question (`alert`) has none. */
  closeLabel?: string | false;
  /** Nothing closes it while its work runs: the cross and every `DialogClose` are off. */
  busy?: boolean;
  /** Makes the body and the footer one form, so the footer's submit button sends it. */
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  noValidate?: boolean;
  children?: React.ReactNode;
};

/** Title, body and footer inside a `DialogShell`: the title and the footer stay put while a long body scrolls between them. */
export function DialogFrame({ title, label, description, error, footer, closeLabel = "Close", busy, onSubmit, noValidate, children }: DialogFrameProps) {
  const alert = React.useContext(Alert);
  const Title = alert ? AlertTitle : PlainTitle;
  const Description = alert ? AlertDescription : PlainDescription;
  const cross = !alert && closeLabel !== false;
  const inner = (
    <>
      {(description || children) && (
        <div className="ui-scroll ui-dialog__body">
          {description && <Description className="ui-dialog__desc">{description}</Description>}
          {children}
        </div>
      )}
      {(error || footer) && (
        <div className="ui-dialog__foot">
          {error && <p role="alert" className="ui-dialog__error">{error}</p>}
          {footer}
        </div>
      )}
    </>
  );
  return (
    <Busy.Provider value={!!busy}>
      <Title aria-label={label} className={cn("ui-dialog__title", cross && "ui-dialog__title--x")}>{title}</Title>
      {onSubmit ? <form className="ui-dialog__form" noValidate={noValidate} onSubmit={onSubmit}>{inner}</form> : inner}
      {/* Last in the page, so focus starts on the first field and not on the way out. */}
      {cross && <PlainClose render={<IconButton label={closeLabel} lean="turn" disabled={busy} className="ui-dialog__x"><Icon name="x" className="size-5" /></IconButton>} />}
    </Busy.Provider>
  );
}

/**
 * One task over the page, then back to where she was.
 * @example <Dialog open={open} onClose={close} title="Coffee with Ines?" description="…" onSubmit={send}
 *   footer={<><DialogClose>Cancel</DialogClose><Button type="submit" size="compact">Ask</Button></>}>fields</Dialog>
 */
export function Dialog({ title, label, description, error, footer, closeLabel, busy, onSubmit, noValidate, children, ...shell }: Omit<DialogShellProps, "children" | "label" | "controller"> & DialogFrameProps) {
  return (
    <DialogShell {...shell} {...(busy && { dismissible: false })}>
      <DialogFrame {...{ title, label, description, error, footer, closeLabel, busy, onSubmit, noValidate }}>{children}</DialogFrame>
    </DialogShell>
  );
}

/** Any button that closes the dialog it sits in: Cancel, Done. `bare` takes none of the pill's look. */
export function DialogClose({ variant = "outline", size = "compact", bare, className, ...rest }: ButtonLook & { bare?: boolean } & Omit<React.ComponentProps<typeof PlainClose>, "className"> & { className?: string }) {
  const Close = React.useContext(Alert) ? AlertClose : PlainClose;
  const busy = React.useContext(Busy);
  return <Close {...rest} disabled={busy || rest.disabled} className={bare ? className : buttonClass({ variant, size }, className)} />;
}

/**
 * A question before an action. Focus starts on the safe answer. `form` is for one that collects fields: focus starts on
 * the first field, and a stray press outside can't lose what was typed. While `busy`, the answer spins and can't be
 * given twice. In the signed-in shells a plain question is `askConfirm` (src/app/layout/confirm.ts), which needs no markup.
 */
export function ConfirmDialog({ open, title, children, error, confirmLabel, cancelLabel = "Keep it", busy, danger, form, onConfirm, onClose }: {
  open?: boolean; title: React.ReactNode; children?: React.ReactNode; error?: React.ReactNode; confirmLabel: string; cancelLabel?: string; busy?: boolean; danger?: boolean; form?: boolean;
  onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Dialog
      open={open} onClose={onClose} busy={busy} size="sm" alert={!form} closeLabel={false} {...(form && { closeOnOutsidePress: false })} title={title} error={error}
      footer={(
        <>
          <DialogClose>{cancelLabel}</DialogClose>
          <Button size="compact" variant={danger ? "danger" : "primary"} busy={busy} busyLabel="Working…" onClick={onConfirm}>{confirmLabel}</Button>
        </>
      )}
    >
      {children}
    </Dialog>
  );
}
