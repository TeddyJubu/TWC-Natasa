// @vitest-environment jsdom
// The workbench draws the password and delete forms several times on one page: each copy labels and describes its own
// fields (React.useId), never the first copy's (docs/agents/components.md).
import { render, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PasswordForm } from "./AccountSettings";
import { DeleteAccountForm } from "./DeleteAccount";

const noop = () => {};

describe("settings forms drawn twice", () => {
  it("each password form names its own fields and its own error", () => {
    const { container } = render(<>
      <PasswordForm busy={false} error={null} onSubmit={noop} onCancel={noop} />
      <PasswordForm busy={false} error="That current password didn’t match." onSubmit={noop} onCancel={noop} />
    </>);
    const [one, two] = [...container.querySelectorAll("form")].map((f) => within(f));
    expect(one!.getByLabelText(/Current password/)).not.toBe(two!.getByLabelText(/Current password/));
    expect(one!.getByLabelText(/New password/)).not.toBe(two!.getByLabelText(/New password/));
    const current = two!.getByLabelText(/Current password/);
    expect(document.getElementById(current.getAttribute("aria-describedby")!.split(" ")[0]!)!.textContent).toContain("didn’t match");
  });

  it("each delete form names its own password field and error", () => {
    const { container } = render(<>
      <DeleteAccountForm hasPassword busy={false} error={null} onSubmit={noop} onCancel={noop} />
      <DeleteAccountForm hasPassword busy={false} error="Wrong password." onSubmit={noop} onCancel={noop} />
    </>);
    const [one, two] = [...container.querySelectorAll("form")].map((f) => within(f));
    expect(one!.getByLabelText("Your password")).not.toBe(two!.getByLabelText("Your password"));
    const field = two!.getByLabelText("Your password");
    expect(document.getElementById(field.getAttribute("aria-describedby")!.split(" ")[0]!)!.textContent).toContain("Wrong password");
  });
});
