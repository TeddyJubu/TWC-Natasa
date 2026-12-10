// @vitest-environment jsdom
// A choice group in error marks its own inputs invalid, radios as much as checkboxes (PUB-9; DESIGN.md: "mark invalid
// controls with aria-invalid"), whether the error came from the shared check or the browser's own.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FieldErrors } from "./form-state";
import { Choices } from "./twc-fields";

afterEach(cleanup);

const inputs = (name: string) => [...document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)];

describe("Choices in error", () => {
  it.each(["radio", "checkbox"] as const)("marks every %s invalid when the shared check names the group, and none otherwise", (type) => {
    const { rerender } = render(
      <FieldErrors.Provider value={new Map([["coming", "Please answer this question."]])}>
        <Choices type={type} name="coming" legend="Are you coming?" options={["Yes", "No"]} required />
      </FieldErrors.Provider>,
    );
    expect(inputs("coming").map((i) => i.getAttribute("aria-invalid"))).toEqual(["true", "true"]);
    expect(document.getElementById(inputs("coming")[0]!.getAttribute("aria-describedby")!)?.textContent).toBe("Please answer this question.");
    rerender(
      <FieldErrors.Provider value={new Map()}>
        <Choices type={type} name="coming" legend="Are you coming?" options={["Yes", "No"]} required />
      </FieldErrors.Provider>,
    );
    expect(inputs("coming").map((i) => i.getAttribute("aria-invalid"))).toEqual([null, null]);
  });

  it("marks a required radio group invalid after the browser's own check finds it empty", () => {
    render(<Choices type="radio" name="coming" legend="Are you coming?" options={["Yes", "No"]} required />);
    fireEvent.invalid(inputs("coming")[0]!);
    expect(inputs("coming")[0]!.getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(screen.getByLabelText("Yes"));
    expect(inputs("coming").map((i) => i.getAttribute("aria-invalid"))).toEqual([null, null]);
  });
});
