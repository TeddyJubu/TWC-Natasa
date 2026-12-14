import * as React from "react";
import { cn } from "@/index";
import { fieldClass } from "./app-classes";

/** Browsers without `field-sizing: content` (Firefox, Safari before 26) get the height from here instead. */
const sizesItself = () => typeof CSS !== "undefined" && !!CSS.supports?.("field-sizing", "content");

/**
 * A one-line text field that shows all of a long answer: the same pill as `<input>` (44px while it fits), growing by a
 * line where an input would cut the text. Still one line of text: Enter sends the form, as in an input, and a pasted
 * line break becomes a space.
 */
export function LineField({ value, onValue, className, ref, ...field }: {
  value: string; onValue: (value: string) => void;
} & Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "onKeyDown" | "rows">) {
  const box = React.useRef<HTMLTextAreaElement | null>(null);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || sizesItself()) return undefined;
    const fit = () => { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [value]);
  return (
    <textarea
      {...field} ref={(el) => { box.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; }} rows={1} value={value} className={cn(fieldClass, "air-line-field", className)}
      onChange={(e) => onValue(e.currentTarget.value.replace(/\s*[\r\n]+\s*/g, " "))}
      onKeyDown={(e) => {
        // 229: in Safari the Enter that confirms a typed candidate comes after the composition has ended.
        if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        // As an input's Enter does: through the form's own button, and not while that is disabled.
        const form = e.currentTarget.form;
        const send = [...(form?.elements ?? [])].find((el): el is HTMLButtonElement => el instanceof HTMLButtonElement && el.type === "submit");
        if (send && !send.matches(":disabled")) form!.requestSubmit(send);
      }}
    />
  );
}
