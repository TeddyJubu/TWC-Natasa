// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GrowText } from "./GrowText";

afterEach(cleanup);

function Form({ onSave, ...props }: { onSave: () => void } & Partial<React.ComponentProps<typeof GrowText>>) {
  const [value, setValue] = React.useState("Hi");
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <GrowText aria-label="Words" value={value} onText={setValue} {...props} />
      <button type="submit" disabled={value === "Hi"}>Save</button>
    </form>
  );
}
const box = () => screen.getByLabelText("Words") as HTMLTextAreaElement;

describe("GrowText", () => {
  it("on one line behaves as an input: a pasted break is a space, Enter presses Save and only while it can be pressed", () => {
    const save = vi.fn();
    render(<Form oneLine onSave={save} />);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(box(), { target: { value: "Hello\n there" } });
    expect(box().value).toBe("Hello there");
    expect(fireEvent.keyDown(box(), { key: "Enter" })).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("Enter saves nothing where the editor prevents it, and is a new line in a longer text", () => {
    const save = vi.fn();
    const { rerender } = render(<Form oneLine onSave={save} onKeyDown={(e) => e.preventDefault()} />);
    fireEvent.change(box(), { target: { value: "Hello" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    rerender(<Form onSave={save} />);
    expect(fireEvent.keyDown(box(), { key: "Enter" })).toBe(true);
    fireEvent.change(box(), { target: { value: "One\nTwo" } });
    expect(box().value).toBe("One\nTwo");
    expect(save).not.toHaveBeenCalled();
  });
  it("the Enter that confirms a typed candidate sends nothing, in Safari too", () => {
    const save = vi.fn();
    render(<Form oneLine onSave={save} />);
    fireEvent.change(box(), { target: { value: "Hello" } });
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    // Safari ends the composition first, so its Enter says isComposing: false, and only the key code tells.
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 229 });
    expect(save).not.toHaveBeenCalled();
  });
  it("a break pasted mid-answer leaves the caret after the paste, not at the end", () => {
    render(<Form oneLine onSave={() => {}} />);
    // "one\n  two" pasted between "Start " and " end", the caret after "two"
    fireEvent.change(box(), { target: { value: "Start one\n  two end", selectionStart: 15, selectionEnd: 15 } });
    expect(box().value).toBe("Start one two end");
    expect([box().selectionStart, box().selectionEnd]).toEqual([13, 13]);
  });
  it("collapses a pasted break before the browser counts it against maxLength", () => {
    const insert = vi.fn(() => true);
    Object.assign(document, { execCommand: insert });
    try {
      const paste = (text: string) => fireEvent.paste(box(), { clipboardData: { getData: () => text } });
      const { rerender } = render(<Form oneLine onSave={() => {}} />);
      expect(paste("one\r\n      two")).toBe(false); // ours, not the browser's as well
      expect(insert.mock.calls).toEqual([["insertText", false, "one two"]]);
      expect(paste("one two")).toBe(true);
      rerender(<Form onSave={() => {}} />);
      expect(paste("one\ntwo")).toBe(true); // a longer text keeps its breaks
      expect(insert).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });
});
