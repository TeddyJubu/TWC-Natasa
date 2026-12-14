import * as React from "react";
import { cn } from "@/index";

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
