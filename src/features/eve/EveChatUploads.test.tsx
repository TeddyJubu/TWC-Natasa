// @vitest-environment jsdom
// Attaching pictures in Eve's chat: the @/ui button, drag and drop, or paste; only then is she asked what it is for, and
// her answer sends the file through its route. Only its opaque id goes with her message to Eve.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

const uploads = vi.hoisted(() => ({
  prepareUpload: vi.fn(async (file: File) => file),
  sendUpload: vi.fn(async (file: File, kind: string) => ({ id: (kind === "neighborhood-logo" ? "b" : kind === "event-flyer" ? "f" : "a").repeat(32), kind, bytes: file.size, width: 2, height: 2 })),
}));
vi.mock("./uploads-client", async (orig) => ({ ...(await orig<object>()), prepareUpload: uploads.prepareUpload, sendUpload: uploads.sendUpload }));

vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
import EveChat from "./EveChat";

const png = (name = "picture.png") => new File(["x"], name, { type: "image/png" });
let posts: Record<string, unknown>[] = [];

beforeEach(() => {
  uploads.prepareUpload.mockClear();
  uploads.sendUpload.mockClear();
  posts = [];
  let n = 0;
  Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: () => {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/eve-proposals") return Response.json({ proposals: [], undos: [] });
    if (url.startsWith("/api/eve/v1/session")) {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return Response.json({ sessionId: "s1", deliveryId: "d1" });
      }
      return new Response(new ReadableStream({ start(controller) { controller.close(); } }));
    }
    return new Response("{}", { status: 503 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const attach = () => screen.getByLabelText("Attach picture") as HTMLInputElement;
const sendMessage = async (text: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: "Message Eve" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  return posts[0]!;
};

const says = (name: string, kind: string) => fireEvent.click(within(screen.getByRole("group", { name: `What is ${name} for?` })).getByRole("button", { name: kind }));
const sendButton = () => screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement;
const field = () => screen.getByRole("textbox", { name: "Message Eve" }) as HTMLTextAreaElement;

describe("attaching a picture in Eve's chat", () => {
  it("shows no question until there is a picture, then asks with nothing chosen and sends nothing before the answer", async () => {
    renderWithQueries(<EveChat onClose={() => {}} />);
    expect(screen.queryByText("What is this picture for?")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(attach(), { target: { files: [png("astoria.png")] } });
    expect(await screen.findByText("What is this picture for?")).toBeTruthy();
    const pills = within(screen.getByRole("group", { name: "What is astoria.png for?" })).getAllByRole("button");
    expect(pills.map((p) => [p.textContent, p.getAttribute("aria-pressed")])).toEqual([["Member photo", "false"], ["Event cover", "false"], ["Neighborhood logo", "false"], ["Event flyer", "false"]]);
    fireEvent.change(field(), { target: { value: "Use this one" } });
    expect(sendButton().disabled).toBe(true);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(field().value).toBe("Use this one");
    expect(uploads.prepareUpload).not.toHaveBeenCalled();
    expect(uploads.sendUpload).not.toHaveBeenCalled();
    expect(posts).toHaveLength(0);
  });

  it("uploads it as what she said, asks which one in the message field, and sends only the opaque id with her own words", async () => {
    renderWithQueries(<EveChat onClose={() => {}} />);
    const file = png("astoria.png");
    fireEvent.change(attach(), { target: { files: [file] } });
    says("astoria.png", "Neighborhood logo");
    expect(document.activeElement).toBe(field());
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(uploads.prepareUpload).toHaveBeenCalledWith(file, "neighborhood-logo");
    expect(uploads.sendUpload).toHaveBeenCalledWith(file, "neighborhood-logo");
    expect(screen.getByText(/astoria\.png · Neighborhood logo/)).toBeTruthy();
    expect(screen.queryByText("What is this picture for?")).toBeNull();
    expect(field().placeholder).toBe("Which neighborhood?");
    const body = await sendMessage("This is the logo for Astoria");
    expect(body).toEqual({ message: "This is the logo for Astoria", uploads: ["b".repeat(32)] });
    expect(JSON.stringify(body)).not.toMatch(/astoria|blob|\/media\/|\.png/);
    expect(await screen.findByText("Picture attached")).toBeTruthy();
    expect(screen.queryByText(/astoria\.png · Neighborhood logo/)).toBeNull();
  });

  it("asks the same of a dropped picture and a pasted one, each answered on its own", async () => {
    const { container } = renderWithQueries(<EveChat onClose={() => {}} />);
    const dropped = png("dropped.png"), pasted = png("pasted.png");
    const chat = container.querySelector(".eve-chat")!;
    fireEvent.dragEnter(chat, { dataTransfer: { types: ["Files"], files: [dropped] } });
    expect(chat.getAttribute("data-drop")).toBe("true");
    fireEvent.drop(chat, { dataTransfer: { types: ["Files"], files: [dropped] } });
    expect(chat.getAttribute("data-drop")).toBeNull();
    fireEvent.paste(field(), { clipboardData: { files: [pasted], items: [] } });
    says("dropped.png", "Event cover");
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(uploads.sendUpload.mock.calls).toEqual([[dropped, "event-cover"]]);
    fireEvent.change(field(), { target: { value: "Use these" } });
    expect(sendButton().disabled).toBe(true);
    says("pasted.png", "Member photo");
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(uploads.sendUpload).toHaveBeenLastCalledWith(pasted, "member-photo");
  });

  it("keeps her draft and says why when a picture is refused, and lets her answer again or remove it", async () => {
    uploads.sendUpload.mockRejectedValueOnce(new Error("Please choose a PNG or WebP logo."));
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.change(field(), { target: { value: "Use this one" } });
    fireEvent.change(attach(), { target: { files: [png("huge.png")] } });
    says("huge.png", "Neighborhood logo");
    expect(await screen.findByText("Please choose a PNG or WebP logo.")).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    says("huge.png", "Member photo");
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Remove huge\.png/ }));
    expect(screen.queryByText(/huge\.png/)).toBeNull();
    expect(field().value).toBe("Use this one");
    expect(document.activeElement).toBe(field());
  });

  it("refuses a file that is no picture at once, with no question", async () => {
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.paste(field(), { clipboardData: { files: [new File(["x"], "notes.pdf", { type: "application/pdf" })], items: [] } });
    expect(await screen.findByText("Please choose a JPG, PNG or WebP image.")).toBeTruthy();
    expect(screen.queryByText("What is this picture for?")).toBeNull();
    fireEvent.change(field(), { target: { value: "Hello" } });
    expect(sendButton().disabled).toBe(true);
  });
});

describe("attaching an event flyer", () => {
  it("says in one plain line that Eve reads it, only for this kind, and sends with no words of her own as the default message", async () => {
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.change(attach(), { target: { files: [png("poster.png")] } });
    says("poster.png", "Member photo");
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(screen.queryByText("Eve reads this picture to fill in the event.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Remove poster\.png/ }));

    fireEvent.change(attach(), { target: { files: [png("flyer.png")] } });
    says("flyer.png", "Event flyer");
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(uploads.prepareUpload).toHaveBeenLastCalledWith(expect.any(File), "event-flyer");
    expect(screen.getByText("Eve reads this picture to fill in the event.")).toBeTruthy();
    expect(field().value).toBe("");
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(sendButton());
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ message: "Make a draft event from this flyer.", uploads: ["f".repeat(32)] });
  });

  it("keeps her own words when she types some, and still needs words for any other kind", async () => {
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.change(attach(), { target: { files: [png("flyer.png")] } });
    says("flyer.png", "Event flyer");
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(await sendMessage("It is a members-only supper")).toEqual({ message: "It is a members-only supper", uploads: ["f".repeat(32)] });

    cleanup();
    posts = [];
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.change(attach(), { target: { files: [png("cover.png")] } });
    says("cover.png", "Event cover");
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(posts).toHaveLength(0);
  });

  it("does not send before the flyer is uploaded, even with no words needed", async () => {
    uploads.sendUpload.mockImplementationOnce(() => new Promise(() => {}));
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.change(attach(), { target: { files: [png("flyer.png")] } });
    says("flyer.png", "Event flyer");
    await waitFor(() => expect(uploads.sendUpload).toHaveBeenCalled());
    expect(sendButton().disabled).toBe(true);
    expect(posts).toHaveLength(0);
  });
});
