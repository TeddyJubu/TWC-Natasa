// @vitest-environment jsdom
// <BookCoffeeButton> (SYE-84): the dialog says what is shared, sends her line, and shows the server's refusal.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

const bookCoffeeFn = vi.fn();
vi.mock("./fns", () => ({ bookCoffeeFn: (input: unknown) => bookCoffeeFn(input) }));
import { BookCoffeeButton } from "./BookCoffeeButton";

afterEach(() => { cleanup(); bookCoffeeFn.mockReset(); });
const open = () => {
  renderWithQueries(<BookCoffeeButton member={{ name: "Ana Petrović", catalogueNumber: 7 }} />, []);
  fireEvent.click(screen.getByRole("button", { name: "Book a coffee" }));
};

it("says her address is shared, sends her line and confirms", async () => {
  bookCoffeeFn.mockResolvedValue({ sent: true });
  open();
  expect(screen.getByText(/your email address, so she can reply to you directly/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("A line for Ana (optional)"), { target: { value: "Loved your post" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask for a coffee" }));
  await waitFor(() => expect(bookCoffeeFn).toHaveBeenCalledWith({ data: { member: 7, note: "Loved your post", attempt: expect.any(String) } }));
  expect((await screen.findByRole("status")).textContent).toMatch(/^Sent\. We emailed Ana.* and your note/);
  cleanup();
  // With no line written, no note is claimed.
  open();
  fireEvent.click(screen.getByRole("button", { name: "Ask for a coffee" }));
  expect((await screen.findByRole("status")).textContent).not.toContain("note");
});

it("hands focus to Done once \"Sent.\" replaces the form, never to the page's body (TWCN-21, MEM-1)", async () => {
  bookCoffeeFn.mockResolvedValue({ sent: true });
  open();
  const ask = screen.getByRole("button", { name: "Ask for a coffee" });
  ask.focus();
  fireEvent.click(ask);
  await screen.findByRole("status");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Done" })));
});

it("sends one whose answer was lost again under the same mark", async () => {
  bookCoffeeFn.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({ sent: true });
  open();
  fireEvent.click(screen.getByRole("button", { name: "Ask for a coffee" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Ask for a coffee" }));
  await screen.findByRole("status");
  const [first, second] = bookCoffeeFn.mock.calls.map(([input]) => (input as { data: { attempt: string } }).data.attempt);
  expect(second).toBe(first);
});

it("shows the server's refusal in the dialog", async () => {
  bookCoffeeFn.mockRejectedValue(new Error("You asked Ana for a coffee recently. Give her time to reply."));
  open();
  fireEvent.click(screen.getByRole("button", { name: "Ask for a coffee" }));
  expect((await screen.findByRole("alert")).textContent).toBe("You asked Ana for a coffee recently. Give her time to reply.");
});
