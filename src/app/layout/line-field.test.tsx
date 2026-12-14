// @vitest-environment jsdom
import * as React from "react";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LineField } from "./LineField";

function Form({ send, disabled = false }: { send: () => void; disabled?: boolean }) {
  const [value, setValue] = React.useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }}>
      <label htmlFor="line">Line</label>
      <LineField id="line" value={value} onValue={setValue} />
      <button type="submit" disabled={disabled}>Save</button>
    </form>
  );
}
const field = () => screen.getByRole("textbox", { name: "Line" }) as HTMLTextAreaElement;

afterEach(cleanup);

describe("LineField, a one-line field that grows instead of cutting its text", () => {
  it("stays one line: a pasted line break becomes a space, and Enter types none", () => {
    render(<Form send={() => {}} />);
    fireEvent.change(field(), { target: { value: "Retail partners,\n  and a bookkeeper" } });
    expect(field().value).toBe("Retail partners, and a bookkeeper");
    const enter = createEvent.keyDown(field(), { key: "Enter" });
    fireEvent(field(), enter);
    expect(enter.defaultPrevented).toBe(true);
  });
  it("Enter sends the form as an input's does, and nothing while its button is disabled", () => {
    const send = vi.fn();
    const { rerender } = render(<Form send={send} />);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(send).toHaveBeenCalledTimes(1);
    rerender(<Form send={send} disabled />);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("the Enter that confirms a typed candidate sends nothing, in Safari too", () => {
    const send = vi.fn();
    render(<Form send={send} />);
    fireEvent.keyDown(field(), { key: "Enter", isComposing: true });
    // Safari ends the composition first, so its Enter says isComposing: false, and only the key code tells.
    fireEvent.keyDown(field(), { key: "Enter", keyCode: 229 });
    expect(send).not.toHaveBeenCalled();
  });
});
