// Files and photos. Each is a real file input under a label, so a keyboard, a phone's camera and a form all reach it.
// Look and motion: file.css. The page checks, shrinks and sends what it is given (src/app/resize-image.ts).
import * as React from "react";
import { cn } from "@/index";
import { IconButton, Spinner, Tick } from "./button";
import { buttonClass, textLinkClass, type ButtonLook } from "./button-class";
import { Icon, type IconName } from "./icon";

type PickProps = {
  /** As an input's `accept`: "image/jpeg,image/png,image/webp". */
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  /** The first chosen, then the rest. The same file can be chosen again straight after. */
  onFiles: (files: File[]) => void;
  ref?: React.Ref<HTMLInputElement>;
  id?: string;
  "aria-label"?: string; "aria-describedby"?: string; "aria-invalid"?: React.AriaAttributes["aria-invalid"];
};
function FileInput({ onFiles, className, ...rest }: PickProps & { className?: string }) {
  return (
    <input {...rest} type="file" className={className} onChange={(e) => {
      const files = [...(e.currentTarget.files ?? [])];
      e.currentTarget.value = "";
      if (files.length) onFiles(files);
    }} />
  );
}

/**
 * "Choose photos", as a pill, as underlined words in a row (`link`), `link="tool"` in the signed-in tools' rows, or as
 * its icon and a word that underline under the pointer (`link="quiet"`, a composer's Photo). `round` is its icon alone in
 * IconButton’s `plain` circle, beside a message field, its label the name and the tooltip. `of` finishes the name for a screen
 * reader: "Replace for Ana".
 */
export function FileButton({ label, of, icon = "image", link, round, variant = "outline", size = "compact", busy, busyLabel, disabled, className, ...pick }: ButtonLook & PickProps & {
  label: string; of?: string; icon?: IconName | null; link?: true | "tool" | "quiet"; round?: boolean; busy?: boolean; busyLabel?: string; className?: string;
}) {
  if (round) {
    return (
      <label title={label} aria-busy={busy || undefined} className={cn("air-icon-btn air-icon-btn--sm ui-file ui-file--round", className)}>
        {busy ? <span className="ui-mark"><Spinner /></span> : <Icon name={icon ?? "image"} className="size-4.5" />}
        <span className="sr-only">{busy && busyLabel ? busyLabel : label}{of && ` for ${of}`}</span>
        <FileInput {...pick} disabled={disabled || busy} className="sr-only" />
      </label>
    );
  }
  const look = link === "quiet" ? textLinkClass("quiet", "twc-hit ui-file--quiet")
    : link ? textLinkClass(link === true ? "inline" : link, "twc-hit") : buttonClass({ variant, size });
  return (
    <label aria-busy={busy || undefined} className={cn(look, "ui-file", className)}>
      {busy ? <span className="ui-mark"><Spinner /></span> : icon && (!link || link === "quiet") && <Icon name={icon} className="size-3.75" />}
      {busy && busyLabel ? busyLabel : label}{of && <span className="sr-only"> for {of}</span>}
      <FileInput {...pick} disabled={disabled || busy} className="sr-only" />
    </label>
  );
}

/**
 * A place to drop a file, which is also the button that asks for one. `error` refuses what was dropped; `busy` is while it
 * is read or sent. What was chosen is listed by the page, in `FileRow`s.
 */
export function FileDrop({ label = "Drop a photo here, or", action = "choose one", hint, icon = "image", busy, busyLabel = "Uploading…", error, disabled, accept, onFiles, className, id, ...pick }: PickProps & {
  label?: string;
  /** The underlined words that end the line. */
  action?: string;
  /** What it takes: "JPG, PNG or WebP, up to 5 MB". */
  hint?: React.ReactNode; icon?: IconName; busy?: boolean; busyLabel?: string; error?: React.ReactNode; className?: string;
}) {
  // Counted, since moving over a child leaves the label and enters it again.
  const depth = React.useRef(0);
  const [over, setOver] = React.useState(false);
  const out = () => { depth.current = 0; setOver(false); };
  const made = React.useId();
  const inputId = id ?? made;
  return (
    <label
      className={cn("ui-drop", className)} data-over={(over && !busy && !disabled) || undefined} data-refused={error ? "" : undefined} aria-busy={busy || undefined}
      onDragEnter={(e) => { if (e.dataTransfer.types.includes("Files")) { depth.current += 1; setOver(true); } }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => { depth.current -= 1; if (depth.current <= 0) out(); }}
      onDrop={(e) => {
        e.preventDefault(); out();
        const files = [...e.dataTransfer.files];
        if (files.length && !busy && !disabled) onFiles(pick.multiple ? files : files.slice(0, 1));
      }}
    >
      <svg aria-hidden className="ui-drop__edge"><rect width="100%" height="100%" /></svg>
      <span aria-hidden className="ui-drop__mark">{busy ? <Spinner /> : <Icon name={error ? "octagon-alert" : icon} />}</span>
      <span className="ui-drop__title">{busy ? busyLabel : <>{label} <u>{action}</u></>}</span>
      {error ? <span id={`${inputId}-error`} role="alert" className="twc-error">{error}</span> : hint && <span id={`${inputId}-hint`} className="ui-drop__hint">{hint}</span>}
      <FileInput {...pick} id={inputId} accept={accept} onFiles={onFiles} disabled={disabled || busy} aria-invalid={error ? true : pick["aria-invalid"]}
        aria-describedby={[pick["aria-describedby"], error ? `${inputId}-error` : hint && `${inputId}-hint`].filter(Boolean).join(" ") || undefined} />
    </label>
  );
}

const size = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
/**
 * A chosen file: waiting, uploading (with `progress` from 0 to 1 when it is known), in, or refused with why. `children` is
 * what still has to be answered about it, on a line of its own under the name.
 */
export function FileRow({ name, bytes, src, state = "chosen", progress, error, onRemove, children }: {
  name: string; bytes?: number; src?: string; state?: "chosen" | "uploading" | "done" | "refused"; progress?: number; error?: React.ReactNode; onRemove?: () => void; children?: React.ReactNode;
}) {
  const words = state === "refused" ? error : state === "uploading" ? "Uploading…" : state === "done" ? "Uploaded" : bytes !== undefined ? size(bytes) : undefined;
  return (
    <div className="ui-filerow" data-state={state}>
      <span className="ui-filerow__pic" aria-hidden>{src ? <img src={src} alt="" /> : <Icon name={state === "refused" ? "octagon-alert" : "image"} />}</span>
      <span className="ui-filerow__words"><span title={name}>{name}</span>{words && <small role={state === "refused" ? "alert" : "status"}>{words}</small>}</span>
      {state === "done" && <span className="ui-mark"><Tick className="size-5" /></span>}
      {onRemove && <IconButton look="plain" lean="turn" label={`Remove ${name}`} onClick={onRemove}><Icon name="x" className="size-4" /></IconButton>}
      {children && <div className="ui-filerow__more">{children}</div>}
      {state === "uploading" && <span aria-hidden className="ui-filerow__bar" data-unknown={progress === undefined || undefined} style={progress === undefined ? undefined : { scale: `${progress} 1` }} />}
    </div>
  );
}

/** Her round portrait, which is also how she changes it. */
export function PhotoPicker({ src, fallback, label, busy, disabled, className, ...pick }: Omit<PickProps, "multiple"> & {
  src?: string | null;
  /** Her initials, while there is no photo. */
  fallback: string;
  /** What pressing it does: "Replace a portrait (JPG, PNG or WebP, up to 5 MB)". */
  label: string; busy?: boolean; className?: string;
}) {
  return (
    <label className={cn("air-phead-av", className)} aria-busy={busy || undefined}>
      {src ? <img src={src} alt="" /> : <span aria-hidden>{fallback}</span>}
      {busy && <span aria-hidden className="ui-photo__veil"><Spinner /></span>}
      {!busy && <span aria-hidden className="air-photo-btn"><Icon name="camera" className="size-3.75" /></span>}
      <FileInput {...pick} disabled={disabled || busy} aria-label={label} className="sr-only" />
    </label>
  );
}
