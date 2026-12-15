// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoggedActions } from "./kit";
import { KeptState } from "./kit-shared";
import type { LoggedAction } from "./queries";
import { localDateISO } from "@/features/events/format";
import { restoreTz, setTz } from "@/test/tz";

/** Each save waits until the test settles it, so the card can switch layout while it is in flight. */
const pending: { resolve: () => void; reject: (e: Error) => void }[] = [];
const sent: unknown[] = [];
const later = (data: unknown) => { sent.push(data); return new Promise<void>((resolve, reject) => { pending.push({ resolve, reject }); }); };
vi.mock("./mutations", async (orig) => ({
  ...(await orig<typeof import("./mutations")>()),
  useAddLoggedAction: () => useMutation({ mutationFn: later }),
  useEditLoggedAction: () => useMutation({ mutationFn: later }),
}));

const action = {
  id: "a1", member_id: "m1", application_id: null, kind: "call", action_date: "2026-12-01", note: "Called about the photos",
  author_name: "An admin", created_at: "2026-12-01T10:00:00Z", removed_at: null,
} as unknown as LoggedAction;

/** All members draws a member as a table row or a stacked row; crossing that width remounts LoggedActions under one store. */
let client = new QueryClient();
function Card({ kept, look }: { kept: Map<string, unknown>; look: "table" | "rows" }) {
  return (
    <QueryClientProvider client={client}>
      <KeptState.Provider value={kept}>
        {look === "table"
          ? <table><tbody><tr><td><LoggedActions key="table" subject={{ memberId: "m1" }} name="Ada" actions={[action]} /></td></tr></tbody></table>
          : <div><LoggedActions key="rows" subject={{ memberId: "m1" }} name="Ada" actions={[action]} /></div>}
      </KeptState.Provider>
    </QueryClientProvider>
  );
}

afterEach(() => { cleanup(); pending.length = 0; sent.length = 0; });
const today = () => localDateISO();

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

  it("a save that settles after the switch empties the new entry and its date goes back to today; a row drawn meanwhile stays busy", async () => {
    client = new QueryClient();
    const kept = new Map<string, unknown>();
    const { rerender } = render(<Card kept={kept} look="table" />);
    const date = () => screen.getAllByLabelText("Date").at(-1) as HTMLInputElement;
    fireEvent.change(screen.getAllByLabelText(/^Note/).at(-1)!, { target: { value: "Left a voicemail" } });
    fireEvent.change(date(), { target: { value: "2026-12-01" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Log action" })); });
    expect(sent).toHaveLength(1);

    rerender(<Card kept={kept} look="rows" />);
    const log = screen.getByRole("button", { name: /Log action/ });
    expect(log.getAttribute("aria-busy")).toBe("true");
    await act(async () => { fireEvent.click(log); }); // a second press while it saves sends nothing
    expect(sent).toHaveLength(1);

    await act(async () => { pending[0]!.resolve(); });
    expect((screen.getAllByLabelText(/^Note/).at(-1) as HTMLTextAreaElement).value).toBe("");
    expect(date().value).toBe(today());
    expect(screen.getByRole("button", { name: "Log action" }).getAttribute("aria-busy")).toBeNull();
    rerender(<Card kept={kept} look="table" />); // and a fresh row reads the fresh form
    expect(date().value).toBe(today());
  });

  it("an edit saved after the switch closes its editor; one that fails keeps it open with the words", async () => {
    client = new QueryClient();
    const kept = new Map<string, unknown>();
    const { rerender } = render(<Card kept={kept} look="table" />);
    fireEvent.click(screen.getByRole("button", { name: "Edit this Call for Ada" }));
    fireEvent.change(screen.getAllByLabelText(/^Note/)[0]!, { target: { value: "Called twice" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    rerender(<Card kept={kept} look="rows" />);
    await act(async () => { pending[0]!.reject(new Error("Nothing changed.")); });
    expect((screen.getAllByLabelText(/^Note/)[0] as HTMLTextAreaElement).value).toBe("Called twice");

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    rerender(<Card kept={kept} look="table" />);
    await act(async () => { pending[1]!.resolve(); });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getAllByLabelText(/^Note/)).toHaveLength(1); // only the new entry's
  });

  it("today is the admin's own day: on a New York evening past UTC midnight the form shows that evening's date", async () => {
    setTz("America/New_York");
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-16T01:00:00Z") }); // 8 pm on the 15th in New York
    try {
      client = new QueryClient();
      const kept = new Map<string, unknown>();
      render(<Card kept={kept} look="table" />);
      const date = () => screen.getAllByLabelText("Date").at(-1) as HTMLInputElement;
      expect(date().value).toBe("2026-12-15");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Log action" })); });
      await act(async () => { pending[0]!.resolve(); });
      expect(date().value).toBe("2026-12-15");
    } finally {
      vi.useRealTimers();
      restoreTz();
    }
  });
});
