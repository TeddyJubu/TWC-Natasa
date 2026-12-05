// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fieldErrorsFrom } from "./form-state";

describe("fieldErrorsFrom", () => {
  it("ties a shared check's errors to their fields, in page order, and keeps one with no field", () => {
    document.body.innerHTML = `<form>
      <div data-question="Your name"><input id="n" name="name"></div>
      <fieldset data-question="Membership"><input id="m1" type="radio" name="membership" value="keep"><input type="radio" name="membership" value="leave"></fieldset>
    </form>`;
    const form = document.querySelector("form")!;
    expect(fieldErrorsFrom(form, { membership: "Choose one.", name: "Say who you are.", form: "Reload the page." })).toEqual([
      { key: "name", targetId: "n", question: "Your name", message: "Say who you are." },
      { key: "membership", targetId: "m1", question: "Membership", message: "Choose one." },
      { key: "form", targetId: "", question: "This form", message: "Reload the page." },
    ]);
  });
});
