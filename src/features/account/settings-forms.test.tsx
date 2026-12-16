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

describe("what the settings forms say (UX audit 2026-12-16)", () => {
  it("states the new password's rule before she submits, on the field's description (ACC-10)", () => {
    const { container } = render(<PasswordForm busy={false} error={null} onSubmit={noop} onCancel={noop} />);
    const field = within(container).getByLabelText("New password", { selector: "input" });
    const said = field.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent).join(" ");
    expect(said).toMatch(/^At least 8 characters\./);
    expect(field.getAttribute("minlength")).toBe("8");
  });

  it("names what outlasts a deletion in plain words, never the tools' own names, in lines short enough to read (ACC-12, ACC-13)", () => {
    const { container } = render(<DeleteAccountForm hasPassword busy={false} error={null} onSubmit={noop} onCancel={noop} />);
    const text = container.textContent!;
    // Owner's decision, 2026-12-16: "plain delete wording"; what is kept and for how long stays word for word.
    expect(text).toContain("chats with our admin assistant end within 30 days");
    expect(text).toContain("our event booking system keeps its record of the events you signed up for (your upcoming ones changed to “can’t go”)");
    expect(text).toContain("our backups keep them for up to 30 days");
    expect(text).toContain("the admins’ log of their own actions keeps an id, never your name or address");
    expect(text).not.toMatch(/\bCal\b|assistant’s conversations|events system/);
    // 58ch keeps every line to about 80 characters in Archivo (65ch ran to 87 on a desktop: ACC-12 follow-up).
    for (const p of container.querySelectorAll("p")) expect(p.className).toMatch(/\bmax-w-\[58ch\]/);
  });
});
