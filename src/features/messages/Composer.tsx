// The box she writes in: it grows with her words; Enter sends and Shift+Enter begins a new line (on a touch screen, where
// there is no Shift, Enter is always a new line and Send is the button). A count shows near the limit.
import * as React from "react";
import { Button, Counter, GrowText, growField, Icon } from "@/ui";
import { useMedia } from "./use-messages.ts";
import { cleanBody, MAX_BODY } from "./wire.ts";

/** The count shows from here. */
const SHOW_COUNT_AT = Math.floor(MAX_BODY * 0.9);

export function Composer({ name, text, onText, onSend, onTyping, inputRef }: {
  name: string; text: string; onText: (text: string) => void; onSend: (body: string) => void; onTyping: () => void; inputRef?: React.Ref<HTMLTextAreaElement>;
}) {
  const touch = useMedia("(hover: none) and (pointer: coarse)");
  const counter = React.useId();
  const body = cleanBody(text);
  function submit() {
    if (body === null) return;
    onSend(body);
  }
  return (
    <form method="post" className="msg-in" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="msg-in-box">
        <GrowText
          ref={inputRef} className={growField} value={text} maxLength={MAX_BODY} rows={1} aria-label={`Message to ${name}`} placeholder="Write a message"
          aria-describedby={text.length >= SHOW_COUNT_AT ? counter : undefined} enterKeyHint={touch ? "enter" : "send"} autoComplete="off"
          onText={(v) => { onText(v); if (v.trim()) onTyping(); }}
          onKeyDown={(e) => {
            // 229: a composition's own Enter (Safari fires it after the composition has ended).
            if (e.key !== "Enter" || e.shiftKey || touch || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            submit();
          }}
        />
        {text.length >= SHOW_COUNT_AT && <Counter id={counter} count={text.length} max={MAX_BODY} className="msg-count" />}
      </div>
      <Button type="submit" size="caps" disabled={body === null}><Icon name="send" className="size-4" />Send</Button>
    </form>
  );
}
