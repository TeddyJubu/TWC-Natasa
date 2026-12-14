import * as React from "react";
import { cn } from "@/index";

/**
 * A text box as tall as its words, so a long answer wraps on a phone instead of running out of sight in one line.
 * `oneLine` keeps line breaks out, as an input does: Enter presses the form's Save (unless `onKeyDown` prevents it) and
 * a pasted break becomes a space. The browser sizes it (`field-sizing`); where it can't yet (older iPhones), its height is measured as the words or the width change.
 */
export function GrowText({ oneLine, value, onText, onKeyDown, className, ...props }: {
  oneLine?: boolean; value: string; onText: (value: string) => void;
} & Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "ref">) {
  const box = React.useRef<HTMLTextAreaElement>(null);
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
    e.currentTarget.form?.querySelector<HTMLButtonElement>("button[type=submit]")?.click();
  };
  return (
    <textarea ref={box} rows={1} {...props} value={value} className={cn("resize-none [field-sizing:content]", className)}
      onKeyDown={keys}
      onChange={(e) => onText(oneLine ? e.currentTarget.value.replace(/\s*\n\s*/g, " ") : e.currentTarget.value)} />
  );
}
