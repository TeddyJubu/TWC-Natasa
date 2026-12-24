// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { contrast } from "@/test/contrast";
import { BadgeStickers } from "./BadgeStickers";

afterEach(cleanup);

describe("BadgeStickers", () => {
  it("is a labelled list of washi stickers, in the order given", () => {
    render(<BadgeStickers badges={["founding", "ambassador", "star_of_the_month"]} />);
    const items = within(screen.getByRole("list", { name: "Badges" })).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(["Founding Member", "Ambassador", "Star of the Month"]);
    for (const li of items) expect(li.hasAttribute("title")).toBe(false);
    expect(items.map((li) => li.className.match(/bg-sb-(butter|blush|ev-mint)/)?.[1])).toEqual(["butter", "blush", "ev-mint"]);
    for (const li of items) expect(li.className).toContain("text-sb-ink");
    cleanup();
    render(<BadgeStickers badges={["star_of_the_month", "founding"]} />);
    expect(within(screen.getByRole("list", { name: "Badges" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Star of the Month", "Founding Member"]);
  });
  it("never leaves out Ambassador for want of room", () => {
    render(<BadgeStickers badges={["founding", "connector", "storyteller", "ambassador", "star_of_the_month"]} max={3} />);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Founding Member", "Connector", "Ambassador"]);
  });
  it("shows at most `max`, and nothing at all for none", () => {
    render(<BadgeStickers badges={["founding", "ambassador", "star_of_the_month"]} max={2} className="absolute" />);
    const list = screen.getByRole("list", { name: "Badges" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(list.className).toContain("absolute");
    cleanup();
    const { container } = render(<BadgeStickers badges={[]} />);
    expect(container.innerHTML).toBe("");
    cleanup();
    expect(render(<BadgeStickers badges={["founding"]} max={0} />).container.innerHTML).toBe("");
  });
  it("drops an id it doesn't know instead of drawing a blank sticker", () => {
    render(<BadgeStickers badges={["nope" as never, "founding"]} />);
    expect(within(screen.getByRole("list", { name: "Badges" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Founding Member"]);
  });
  it("keeps ink text at AA on every tape colour", () => {
    for (const tape of ["#faf3bf", "#f6cad5", "#bfe8c6"]) expect(contrast("#151414", tape)).toBeGreaterThan(4.5);
  });
});
