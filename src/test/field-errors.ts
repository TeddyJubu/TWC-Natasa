// Test-only: an error is tied to its field when the field is marked invalid and described by the error's words. A
// radio group is tied through its fieldset's description alone (a radio carries no aria-invalid).
import { expect } from "vitest";

export function expectTied(control: Element, message: string | RegExp) {
  if (control.tagName !== "FIELDSET") expect(control.getAttribute("aria-invalid")).toBe("true");
  const ids = (control.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  const words = ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
  expect(words).toMatch(message);
}
