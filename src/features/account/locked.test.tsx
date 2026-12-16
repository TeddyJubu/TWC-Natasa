// @vitest-environment jsdom
// UX audit ACC-02: a locked part says what it is in its own line, "{Feature} unlocks once you’re welcomed in." (DESIGN.md
// "Locked features"), never one sentence about events, headshots and introductions on every card.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Locked, UnlocksPanel } from "./shared";
import { GatheringsList } from "./GatheringsList";
import { HeadshotBooking } from "./HeadshotBooking";
import { IntroductionsSection } from "./IntroductionsSection";
import { GuestbookSection } from "@/features/guestbook/GuestbookSection";
import { welcomedInWording } from "@/features/membership/plans";

afterEach(cleanup);
const apply = () => screen.queryByRole("link", { name: /start your application/i });

describe("Locked", () => {
  it("says its own line, then its fact, with /join only for an account with no application", () => {
    renderWithQueries(<Locked applied={false} declined={false} line={welcomedInWording("The Zoom calendar")}>Hosts change each month.</Locked>);
    expect(screen.getByText("The Zoom calendar unlocks once you’re welcomed in.")).toBeTruthy();
    expect(screen.getByText("Hosts change each month.")).toBeTruthy();
    expect(apply()!.getAttribute("href")).toBe("/join");
    cleanup();
    renderWithQueries(<Locked applied declined={false} line={welcomedInWording("Events", true)} />);
    expect(screen.getByText("Events unlock once you’re welcomed in.")).toBeTruthy();
    expect(apply()).toBeNull();
  });

  it("a declined account reads the honest answer and Contact, never a line that promises a yes", () => {
    renderWithQueries(<Locked applied={false} declined line={welcomedInWording("Events", true)} />);
    expect(screen.queryByText(/welcomed in/)).toBeNull();
    expect(apply()).toBeNull();
    expect(screen.getByRole("link", { name: /contact us/i }).getAttribute("href")).toBe("/contact");
  });

  it("each card that waits on approval words its own feature", () => {
    renderWithQueries(
      <>
        <HeadshotBooking userId="u1" approved={false} applied declined={false} />
        <GatheringsList userId="u1" approved={false} applied declined={false} hoodList={[]} />
        <IntroductionsSection userId="u1" approved={false} applied declined={false} neighborhood={null} onOpen={() => {}} />
        <GuestbookSection userId="u1" approved={false} applied />
      </>,
    );
    const line = (id: string) => within(document.getElementById(id)!).getByText(/unlocks? once you’re welcomed in\.$/).textContent;
    expect(line("headshot")).toBe("Your headshot session unlocks once you’re welcomed in.");
    expect(line("events")).toBe("Events unlock once you’re welcomed in.");
    expect(line("introductions")).toBe("Introductions unlock once you’re welcomed in.");
    expect(line("guestbook")).toBe("Guestbook unlocks once you’re welcomed in.");
    expect(screen.queryByText(/Members see events, headshot booking/)).toBeNull();
  });
});

describe("UnlocksPanel", () => {
  it("lists every members' card once, each line its card's anchor, and one /join only without an application", () => {
    renderWithQueries(<UnlocksPanel applied={false} />);
    const panel = screen.getByRole("region", { name: "Unlocks once you’re welcomed in" });
    const cards = [["weekly", "This week’s question"], ["market", "Your market"], ["headshot", "Headshot session"], ["events", "Events"],
      ["calendar-feed", "Members’ calendar"], ["introductions", "Introductions"], ["guestbook", "Guestbook"]];
    for (const [id, name] of cards) expect(within(document.getElementById(id)!).getByText(name)).toBeTruthy();
    expect(within(panel).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/join"]);
    cleanup();
    renderWithQueries(<UnlocksPanel applied />);
    expect(screen.getByText(/your application is being reviewed/i)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("arriving at a card's link, a reader lands on its row's heading", () => {
    window.history.replaceState(null, "", "#headshot");
    try {
      renderWithQueries(<UnlocksPanel applied />);
      expect(document.activeElement).toBe(within(document.getElementById("headshot")!).getByRole("heading", { level: 3, name: "Headshot session" }));
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });
});
