// @vitest-environment jsdom
// TWCN-21, MEM-1: an action whose control leaves the page with its answer hands focus to an element that stays or
// arrives, never to <body>; and never takes it from someone who has moved on.
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useFocusLanding } from "./focus-landing";

afterEach(cleanup);

/** A Send that answers later (`answer()`), then gives way to "Sent." and its Done. */
function Sender({ hold }: { hold: { answer?: () => void } }) {
  const land = useFocusLanding();
  const done = React.useRef<HTMLButtonElement>(null);
  const [sent, setSent] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const send = () => {
    setSending(true);
    hold.answer = () => { land(() => done.current); setSending(false); setSent(true); };
  };
  return (
    <div>
      <button type="button">Elsewhere</button>
      {sent ? <button ref={done} type="button">Done</button> : <button type="button" disabled={sending} onClick={send}>Send</button>}
    </div>
  );
}

/** A Discard that answers at once: the bar's buttons go, the card's Edit button stays. */
function Bar() {
  const land = useFocusLanding();
  const edit = React.useRef<HTMLButtonElement>(null);
  const [dirty, setDirty] = React.useState(true);
  return (
    <div>
      <button ref={edit} type="button">Edit</button>
      {dirty && <button type="button" onClick={() => { land(() => edit.current); setDirty(false); }}>Discard</button>}
    </div>
  );
}

describe("useFocusLanding", () => {
  it("moves focus to what stays when the control she used leaves at once", () => {
    render(<Bar />);
    const discard = screen.getByRole("button", { name: "Discard" });
    discard.focus();
    fireEvent.click(discard);
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit" }));
  });

  it("moves focus to what arrives with the answer, once the control has gone", () => {
    const hold: { answer?: () => void } = {};
    render(<Sender hold={hold} />);
    const send = screen.getByRole("button", { name: "Send" });
    send.focus();
    fireEvent.click(send);
    act(() => hold.answer!());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Done" }));
  });

  it("leaves focus alone when she has moved on before the answer came", () => {
    const hold: { answer?: () => void } = {};
    render(<Sender hold={hold} />);
    const send = screen.getByRole("button", { name: "Send" });
    send.focus();
    fireEvent.click(send);
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    act(() => hold.answer!());
    expect(document.activeElement).toBe(elsewhere);
  });
});
