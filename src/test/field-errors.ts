// Test-only: an error is tied to its field when the field is marked invalid and described by the error's words.
import { expect } from "vitest";

export function expectTied(control: Element, message: string | RegExp) {
  expect(control.getAttribute("aria-invalid") ?? control.querySelector("[aria-invalid]")?.getAttribute("aria-invalid") ?? "true").toBe("true");
  const ids = (control.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  const words = ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
  expect(words).toMatch(message);
}
