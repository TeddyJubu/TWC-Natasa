// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useShareLink } from "./share-link";

function Page() {
  const { share, toastNode } = useShareLink();
  return <><button type="button" onClick={() => void share({ title: "A post", path: "/feed?post=p1", copied: "Copied it" })}>Share</button>{toastNode}</>;
}
const set = (key: "share" | "clipboard", value: unknown) => Object.defineProperty(navigator, key, { value, configurable: true });
const press = () => { render(<Page />); fireEvent.click(screen.getByRole("button", { name: "Share" })); };
const url = `${window.location.origin}/feed?post=p1`;

beforeEach(() => { set("share", undefined); set("clipboard", undefined); });
afterEach(cleanup);

describe("useShareLink", () => {
  it("copies the full address and says so", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    set("clipboard", { writeText });
    press();
    expect(await screen.findByText("Copied it")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(url);
  });
  it("opens the phone's share sheet where there is one, and closing it says nothing", async () => {
    const sheet = vi.fn(() => Promise.reject(Object.assign(new Error("closed"), { name: "AbortError" })));
    set("share", sheet);
    press();
    await waitFor(() => expect(sheet).toHaveBeenCalledWith({ title: "A post", url }));
    expect(screen.queryByText(/Couldn’t copy/)).toBeNull();
  });
  it("gives the address itself when it can't be copied", async () => {
    press(); // no share sheet and no clipboard
    expect(await screen.findByText(`Couldn’t copy the link. Here it is: ${url}`)).toBeTruthy();
  });
});
