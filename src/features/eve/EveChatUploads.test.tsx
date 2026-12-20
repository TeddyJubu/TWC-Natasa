// @vitest-environment jsdom
// Attaching pictures in Eve's chat: the @/ui button, drag and drop, or paste; the kind she picks is sent with the file;
// the file is uploaded through its route and only its opaque id goes with her message to Eve.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";

const uploads = vi.hoisted(() => ({
  prepareUpload: vi.fn(async (file: File) => file),
  sendUpload: vi.fn(async (file: File, kind: string) => ({ id: (kind === "neighborhood-logo" ? "b" : "a").repeat(32), kind, bytes: file.size, width: 2, height: 2 })),
}));
vi.mock("./uploads-client", async (orig) => ({ ...(await orig<object>()), prepareUpload: uploads.prepareUpload, sendUpload: uploads.sendUpload }));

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

describe("attaching a picture in Eve's chat", () => {
  it("uses the library's button and the kind she picked, and sends only the opaque id with her own words", async () => {
    renderWithQueries(<EveChat onClose={() => {}} />);
    chooseValue(screen.getByRole("combobox", { name: "Picture is for" }), "neighborhood-logo");
    const file = png("astoria.png");
    fireEvent.change(attach(), { target: { files: [file] } });
    await waitFor(() => expect(uploads.sendUpload).toHaveBeenCalledWith(file, "neighborhood-logo"));
    expect(uploads.prepareUpload).toHaveBeenCalledWith(file, "neighborhood-logo");
    expect(await screen.findByText(/astoria\.png · Neighborhood logo/)).toBeTruthy();
    expect(screen.getByText("Uploaded")).toBeTruthy();
    const body = await sendMessage("This is the logo for Astoria");
    expect(body).toEqual({ message: "This is the logo for Astoria", uploads: ["b".repeat(32)] });
    expect(JSON.stringify(body)).not.toMatch(/astoria|blob|\/media\/|\.png/);
    expect(await screen.findByText("Picture attached")).toBeTruthy();
    expect(screen.queryByText(/astoria\.png · Neighborhood logo/)).toBeNull();
  });

  it("accepts a dropped picture and a pasted one, with the kind shown beside the button", async () => {
    const { container } = renderWithQueries(<EveChat onClose={() => {}} />);
    const dropped = png("dropped.png");
    const chat = container.querySelector(".eve-chat")!;
    fireEvent.dragEnter(chat, { dataTransfer: { types: ["Files"], files: [dropped] } });
    expect(chat.getAttribute("data-drop")).toBe("true");
    fireEvent.drop(chat, { dataTransfer: { types: ["Files"], files: [dropped] } });
    await waitFor(() => expect(uploads.sendUpload).toHaveBeenCalledWith(dropped, "member-photo"));
    expect(chat.getAttribute("data-drop")).toBeNull();
    cleanup();

    renderWithQueries(<EveChat onClose={() => {}} />);
    const pasted = png("pasted.png");
    fireEvent.paste(screen.getByRole("textbox", { name: "Message Eve" }), { clipboardData: { files: [pasted], items: [] } });
    await waitFor(() => expect(uploads.sendUpload).toHaveBeenCalledWith(pasted, "member-photo"));
    expect(await screen.findByText(/pasted\.png · Member photo/)).toBeTruthy();
  });

  it("keeps her draft and says why when a picture is refused, and lets her remove it", async () => {
    uploads.sendUpload.mockRejectedValueOnce(new Error("That image is over 5 MB. Please choose a smaller one."));
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.change(attach(), { target: { files: [png("huge.png")] } });
    expect(await screen.findByText("That image is over 5 MB. Please choose a smaller one.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Message Eve" }), { target: { value: "Use this one" } });
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Remove huge\.png/ }));
    expect(screen.queryByText(/huge\.png · Member photo/)).toBeNull();
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
