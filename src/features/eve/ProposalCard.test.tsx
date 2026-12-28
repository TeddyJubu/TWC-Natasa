// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProposalCard, type Proposal } from "./ProposalCard";
import { changesNothing } from "./proposal-change";

const proposal: Proposal = {
  id: "p1", label: "Cancel an event", area: "events", notifies: true, destructive: true, expiresAt: "2099-01-01T00:00:00.000Z",
  target: "Supper club, Thu 5 Mar 2099 · 6:00 pm – 8:00 pm, The loft",
  rows: [{ label: "Status", before: "Scheduled", after: "Cancelled" }, { label: "Calendar", after: "Club" }, { label: "Colour", before: "#aa3311", after: "#aa3311" }],
  emails: "3 people: everyone Going or Maybe, and everyone on its waitlist", notes: ["Its waitlist is cleared."], seen: "abc",
};
afterEach(cleanup);

describe("Eve's confirm card", () => {
  it("shows what it acts on, each value now and after, whom it emails and the notes", () => {
    const decide = vi.fn();
    render(<ProposalCard proposal={proposal} busy={false} onDecide={decide} />);
    const card = screen.getByRole("region", { name: "Confirm: Cancel an event" });
    expect(card.textContent).toContain("Supper club, Thu 5 Mar 2099");
    expect(screen.getByText("Status").nextElementSibling!.textContent).toBe("Now: Scheduled → Becomes: Cancelled");
    expect(screen.getByText("Calendar").nextElementSibling!.textContent).toBe("Club");
    expect(screen.getByText("Colour").nextElementSibling!.textContent).toBe("#aa3311 (no change)");
    expect(card.textContent).toContain("Emails 3 people: everyone Going or Maybe, and everyone on its waitlist.");
    expect(card.textContent).not.toContain("This may email or notify people.");
    expect(card.textContent).toContain("Its waitlist is cleared.");
    expect(card.textContent).toContain("This can’t be undone from here.");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(decide).toHaveBeenCalledWith("confirm");
  });

  it("keeps the general warning for a change that notifies someone it can't name", () => {
    render(<ProposalCard proposal={{ ...proposal, emails: null }} busy={false} onDecide={vi.fn()} />);
    expect(screen.getByText("This may email or notify people.")).toBeTruthy();
  });

  it("drops that warning when the card knows nobody is emailed", () => {
    render(<ProposalCard proposal={{ ...proposal, emails: "", notes: ["It has ended: nobody is emailed."] }} busy={false} onDecide={vi.fn()} />);
    expect(screen.queryByText("This may email or notify people.")).toBeNull();
    expect(screen.getByText("It has ended: nobody is emailed.")).toBeTruthy();
  });

  it("a change that changes nothing says so and offers only Dismiss (ADM-17)", () => {
    const decide = vi.fn();
    const same = { ...proposal, notifies: false, destructive: false, emails: "", notes: [], rows: [{ label: "Open", before: "No", after: "No" }], nothing: true as const };
    render(<ProposalCard proposal={same} busy={false} onDecide={decide} />);
    expect(screen.getByText("Nothing would change: it is already this way.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(decide).toHaveBeenCalledWith("cancel");
    cleanup();
    // Rows alone never decide it: only the server's mark does, since a write may change more than its rows show.
    const { nothing: _mark, ...unmarked } = same;
    render(<ProposalCard proposal={unmarked} busy={false} onDecide={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    expect(changesNothing({ ...same, problem: "gone" })).toBe(false);
  });

  it("a reply's card offers to take its text into the Mail page's composer instead of confirming", () => {
    const decide = vi.fn();
    const open = vi.fn();
    render(<ProposalCard proposal={{ ...proposal, composer: { id: "m1", text: "Hello" } }} busy={false} onDecide={decide} onOpenInComposer={open} />);
    fireEvent.click(screen.getByRole("button", { name: "Open in composer" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(decide).not.toHaveBeenCalled();
  });

  it("shows long words whole, as text with their lines kept, in a box of their own that a keyboard can scroll", () => {
    const body = "Hi Rosa,\n\nSee you <b>Thursday</b>.\n\nWarmly,\nThe Women’s Collective";
    render(<ProposalCard proposal={{ ...proposal, rows: [{ label: "Subject", after: "Thursday" }, { label: "Message", after: body }, { label: "Intro", before: "Short", after: "y".repeat(200) }] }} busy={false} onDecide={vi.fn()} />);
    const message = screen.getByRole("group", { name: "Message" });
    expect(message.textContent).toBe(body);
    expect(message.className).toBe("eve-text");
    expect(message.tabIndex).toBe(0);
    expect(screen.queryByRole("group", { name: "Subject" })).toBeNull();
    // A change to long words shows both, each named.
    expect(screen.getByRole("group", { name: "Intro, now" }).textContent).toBe("Short");
    expect(screen.getByRole("group", { name: "Intro, becomes" }).textContent).toBe("y".repeat(200));
  });

  it("draws this site's pictures and no others", () => {
    const rows = [{ label: "Photo", before: "On her profile", after: "Removed", beforeImage: "/media/avatars/r/avatar-1.png" }, { label: "Cover image", before: "None", after: "https://evil.test/x.png", afterImage: "https://evil.test/x.png" }];
    render(<ProposalCard proposal={{ ...proposal, rows }} busy={false} onDecide={vi.fn()} />);
    expect(screen.getAllByRole("img").map((img) => [img.getAttribute("src"), img.getAttribute("alt")])).toEqual([["/media/avatars/r/avatar-1.png", "Photo, now"]]);
  });

  it("a batch lists every record by name with its own before and after, in one list that scrolls inside the card", () => {
    const decide = vi.fn();
    const batch = [
      { target: "Message from Vera Visitor", rows: [{ label: "Status", before: "new", after: "archived" }] },
      { target: "Message from Omar Guest", rows: [{ label: "Status", before: "new", after: "archived" }], notes: ["A note for this record."] },
    ];
    render(<ProposalCard proposal={{ ...proposal, label: "Change several records at once", notifies: false, destructive: false, target: "2 records: Archive an inbox message", rows: [], emails: "", notes: ["There is no Undo for this batch."], batch }} busy={false} onDecide={decide} />);
    const list = screen.getByRole("group", { name: "Records in this batch" });
    expect(list.tagName).toBe("OL");
    expect(list.className).toBe("eve-batch");
    expect(list.tabIndex).toBe(0);
    expect(list.textContent).toContain("Message from Vera Visitor");
    expect(list.textContent).toContain("Message from Omar Guest");
    expect(list.textContent).toContain("Now: new → Becomes: archived");
    expect(list.textContent).toContain("A note for this record.");
    expect(screen.getByText("There is no Undo for this batch.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(decide).toHaveBeenCalledWith("confirm");
  });

  it("warns when the page behind has unsaved edits to the same record", () => {
    render(<ProposalCard proposal={{ ...proposal, area: "automations" }} busy={false} unsaved onDecide={vi.fn()} />);
    expect(screen.getByText(/^You have unsaved edits to this automation on this page\./)).toBeTruthy();
    cleanup();
    render(<ProposalCard proposal={proposal} busy={false} onDecide={vi.fn()} />);
    expect(screen.queryByText(/unsaved edits/)).toBeNull();
  });

  it("a change that can't be shown says why and can only be cancelled", () => {
    const decide = vi.fn();
    render(<ProposalCard proposal={{ ...proposal, target: null, rows: [], emails: null, notes: [], problem: "That event wasn’t found." }} busy={false} onDecide={decide} />);
    expect(screen.getByRole("alert").textContent).toContain("That event wasn’t found.");
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(decide).toHaveBeenCalledWith("cancel");
  });
});

describe("a card with the flyer beside its rows", () => {
  const flyer = { ...proposal, label: "Make a draft event from a flyer", destructive: false, emails: "", notes: ["Check the address against the flyer above."], rows: [{ label: "Title", after: "Rooftop Supper" }], picture: { src: "/media/event-covers/abc.webp", alt: "The event flyer you attached, 1400 by 2000 pixels" } };

  it("draws it whole, with its own alt text, as a link that opens it full size in a new tab, before the rows", () => {
    render(<ProposalCard proposal={flyer} busy={false} onDecide={vi.fn()} />);
    const image = screen.getByRole("img", { name: "The event flyer you attached, 1400 by 2000 pixels" });
    expect(image.getAttribute("src")).toBe("/media/event-covers/abc.webp");
    const link = image.closest("a")!;
    expect(link.getAttribute("href")).toBe("/media/event-covers/abc.webp");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.textContent).toContain("Opens full size in a new tab.");
    const compare = link.closest(".eve-compare")!;
    expect(compare.contains(screen.getByText("Title"))).toBe(true);
    expect(link.compareDocumentPosition(screen.getByText("Title")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("region", { name: "Confirm: Make a draft event from a flyer" }).textContent).not.toContain("This may email or notify people.");
  });

  it("draws no picture that is not this site's, and still shows the rows; a card without one is as it was", () => {
    render(<ProposalCard proposal={{ ...flyer, picture: { src: "https://evil.test/x.png", alt: "x" } }} busy={false} onDecide={vi.fn()} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Title").nextElementSibling!.textContent).toBe("Rooftop Supper");
    cleanup();
    const { container } = render(<ProposalCard proposal={proposal} busy={false} onDecide={vi.fn()} />);
    expect(container.querySelector(".eve-compare")).toBeNull();
  });

  it("keeps its picture when there are no rows to show beside it", () => {
    render(<ProposalCard proposal={{ ...flyer, rows: [] }} busy={false} onDecide={vi.fn()} />);
    expect(screen.getByRole("img", { name: /event flyer/ })).toBeTruthy();
  });
});
