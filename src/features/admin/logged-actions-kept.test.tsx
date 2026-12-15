// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { LoggedActions } from "./kit";
import { KeptState } from "./kit-shared";
import type { LoggedAction } from "./queries";

const action = {
  id: "a1", member_id: "m1", application_id: null, kind: "call", action_date: "2026-12-01", note: "Called about the photos",
  author_name: "An admin", created_at: "2026-12-01T10:00:00Z", removed_at: null,
} as unknown as LoggedAction;

/** All members draws a member as a table row or a stacked row; crossing that width remounts LoggedActions under one store. */
function Card({ kept, look }: { kept: Map<string, unknown>; look: "table" | "rows" }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <KeptState.Provider value={kept}>
        {look === "table"
          ? <table><tbody><tr><td><LoggedActions key="table" subject={{ memberId: "m1" }} name="Ada" actions={[action]} /></td></tr></tbody></table>
          : <div><LoggedActions key="rows" subject={{ memberId: "m1" }} name="Ada" actions={[action]} /></div>}
      </KeptState.Provider>
    </QueryClientProvider>
  );
}

afterEach(cleanup);

describe("LoggedActions drafts", () => {
  it("keep an unsaved new entry and an unsaved edit when the card switches between table and rows, both ways", () => {
    const kept = new Map<string, unknown>();
    const { rerender } = render(<Card kept={kept} look="table" />);
    const notes = () => screen.getAllByLabelText(/^Note/) as HTMLTextAreaElement[];
    fireEvent.change(notes()[0], { target: { value: "Left a voicemail" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit this Call for Ada" }));
    // The edit form's note comes first, the new entry's second.
    fireEvent.change(notes()[0], { target: { value: "Called twice about the photos" } });

    rerender(<Card kept={kept} look="rows" />);
    expect(notes().map((n) => n.value)).toEqual(["Called twice about the photos", "Left a voicemail"]);

    rerender(<Card kept={kept} look="table" />);
    expect(notes().map((n) => n.value)).toEqual(["Called twice about the photos", "Left a voicemail"]);
  });
});
