// FormSent: what stands where a form was, once it has gone. Look and motion: sent.css.
import * as React from "react";
import { cn } from "@/index";
import { Tick } from "./button";

const TONE = { lime: "twc-c-lime", butter: "twc-c-butter" } as const;

export type FormSentProps = {
  /** The small capitals over it: "Message received". */
  kicker: React.ReactNode;
  title: React.ReactNode;
  titleAs?: "h2" | "h3";
  /** `large`: the 32/40px heading the canvas draws on the contact, partnership and event-request pages. */
  size?: "default" | "large";
  /** Its colour field: `lime` for a message, `butter` for an application. */
  tone?: "lime" | "butter";
  className?: string;
  /** Its sentences: a `<p>`, a list, a button that starts again. */
  children?: React.ReactNode;
};

/**
 * A sent form's thank-you, on a colour field. The form and the button she pressed are gone, so as it is drawn the focus
 * moves to its heading and a screen reader reads it out; a check draws itself once beside the words over it.
 */
export function FormSent({ kicker, title, titleAs: Title = "h2", size = "default", tone = "lime", className, children }: FormSentProps) {
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => heading.current?.focus(), []);
  return (
    <div role="status" className={cn("twc-fdone", TONE[tone], className)}>
      <p className="twc-fmono ui-sent__kicker"><Tick />{kicker}</p>
      <Title ref={heading} tabIndex={-1} className={cn("twc-h3 outline-none", size === "large" && "text-[32px] sm:text-[40px]")}>{title}</Title>
      {children}
    </div>
  );
}
