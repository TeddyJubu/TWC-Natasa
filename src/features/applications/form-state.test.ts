// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { collectErrors, fieldErrorsFrom } from "./form-state";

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

  it("shows the browser's and the shared check's problems together, in page order, the browser's winning a field both name", () => {
    document.body.innerHTML = `<form>
      <div data-question="Your name"><input id="n" name="name" required></div>
      <div data-question="Note"><input id="t" name="note"></div>
    </form>`;
    const form = document.querySelector("form")!;
    expect(fieldErrorsFrom(form, { note: "Too long.", name: "Say who you are." }, collectErrors(form))).toEqual([
      { key: "name", targetId: "n", question: "Your name", message: "Please answer this question." },
      { key: "note", targetId: "t", question: "Note", message: "Too long." },
    ]);
  });
});

describe("collectErrors", () => {
  it("holds only an email field to the email rule, and only when it has a value", () => {
    document.body.innerHTML = `<form>
      <input id="a" name="email" type="email">
      <input id="b" name="email" type="tel" value="718 555 0100">
    </form>`;
    expect(collectErrors(document.querySelector("form")!)).toEqual([]);
  });

  it("refuses a signing date past the input's own bounds", () => {
    document.body.innerHTML = `<form><input id="d" name="date" type="date" data-signing-date max="2000-01-01" value="${new Date().toISOString().slice(0, 10)}"></form>`;
    expect(collectErrors(document.querySelector("form")!).map((e) => e.key)).toEqual(["date"]);
  });
});
