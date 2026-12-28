// @vitest-environment jsdom
// <HelpMeWrite> (SYE-94): her notes go to /api/lexicon/help, the draft comes back editable, and "Use this draft" hands
// the field her edited text without saving anything; a refusal shows in the dialog.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { Refusal } from "@/app/refusal";

const postApi = vi.fn();
vi.mock("@/app/api", () => ({ postApi: (...args: unknown[]) => postApi(...args) }));
import { HelpMeWrite } from "./HelpMeWrite";
import { asSentence, HELP_FIELDS, HELP_PROMPTS } from "./help";

afterEach(() => { cleanup(); postApi.mockReset(); });
const open = (onUse = vi.fn(), left: number | null = 3) => {
  renderWithQueries(<HelpMeWrite prompt="what_i_do" current="pots" left={left} onUse={onUse} />, []);
  fireEvent.click(screen.getByRole("button", { name: /Help me write it/ }));
  return onUse;
};

it("starts from the field's text, sends her notes and hands back her edit of the draft", async () => {
  postApi.mockResolvedValue({ draft: "I throw stoneware pots in Astoria.", left: 2 });
  const onUse = open();
  expect(screen.getByText(/3 drafts left today/)).toBeTruthy();
  expect(screen.getByText(/nothing is saved until you save\./)).toBeTruthy();
  const notes = screen.getByLabelText("Your notes") as HTMLTextAreaElement;
  expect(notes.value).toBe("pots");
  fireEvent.change(notes, { target: { value: "pots, stoneware, astoria" } });
  fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
  await waitFor(() => expect(postApi).toHaveBeenCalledWith("/api/lexicon/help", { prompt: "what_i_do", notes: "pots, stoneware, astoria" }));
  const draft = (await screen.findByLabelText("Your draft")) as HTMLTextAreaElement;
  expect(draft.value).toBe("I throw stoneware pots in Astoria.");
  expect(screen.getByText(/2 drafts left today/)).toBeTruthy();
  fireEvent.change(draft, { target: { value: "I throw   stoneware\npots." } });
  fireEvent.click(screen.getByRole("button", { name: "Use this draft" }));
  expect(onUse).toHaveBeenCalledWith("I throw stoneware pots.");
  expect(screen.queryByLabelText("Your draft")).toBeNull();
});

it("shows the server's refusal, and offers no draft once none are left", async () => {
  postApi.mockRejectedValue(new Refusal("You’ve used today’s drafts. Write it in your own words, or try again tomorrow.", 429, "TOO_MANY_REQUESTS"));
  open();
  fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/used today’s drafts/);
  cleanup();
  open(vi.fn(), 0);
  expect((screen.getByRole("button", { name: "Write a draft" }) as HTMLButtonElement).disabled).toBe(true);
});

it("keeps the count of drafts left when a later try fails", async () => {
  postApi.mockResolvedValueOnce({ draft: "Pots.", left: 2 }).mockRejectedValueOnce(new Refusal("We couldn’t reach the server.", 0, "NETWORK"));
  open();
  fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
  fireEvent.click(await screen.findByRole("button", { name: "Write another" }));
  await screen.findByText("We couldn’t reach the server.");
  expect(screen.getByText(/2 drafts left today/)).toBeTruthy();
});

it("asks for a draft without submitting a form it sits in (the Lexicon editor saves on submit)", async () => {
  postApi.mockResolvedValue({ draft: "Pots.", left: 2 });
  const save = vi.fn((e: React.FormEvent) => e.preventDefault());
  renderWithQueries(<form onSubmit={save}><HelpMeWrite prompt="what_i_do" current="pots" left={3} onUse={vi.fn()} /></form>, []);
  fireEvent.click(screen.getByRole("button", { name: /Help me write it/ }));
  fireEvent.click(screen.getByRole("button", { name: "Write a draft" }));
  expect(await screen.findByLabelText("Your draft")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it("opens with the field's question as a sentence of its own, on every field", () => {
  for (const prompt of HELP_PROMPTS) {
    renderWithQueries(<HelpMeWrite prompt={prompt} current="" left={3} onUse={vi.fn()} />, []);
    fireEvent.click(screen.getByRole("button", { name: /Help me write it/ }));
    const text = screen.getByRole("dialog").textContent ?? "";
    const label = HELP_FIELDS[prompt].label.trim();
    expect(text, prompt).toContain(`${label}${/[.?!…]$/.test(label) ? "" : "."} Give us a few rough notes`);
    cleanup();
  }
  expect(asSentence("How your business started, in 3 sentences")).toBe("How your business started, in 3 sentences.");
  expect(asSentence("★ What do you do, in one line?")).toBe("★ What do you do, in one line?");
});
