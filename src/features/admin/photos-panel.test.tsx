// @vitest-environment jsdom
// /admin/photos: many files at once, the admin says whose each is, nothing is sent before Save, and a failure stays.
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithQueries } from "@/test/dom";
import { serverAnswer } from "@/test/fake-fns";
import type { AdminMember, ImportedMember } from "./queries";

const server = vi.hoisted(() => ({ members: [] as unknown[], imported: [] as unknown[], applications: [] as unknown[], sent: [] as Record<string, string>[], removed: [] as unknown[], fail: new Set<string>() }));
const guard = vi.hoisted(() => vi.fn<(dirty: boolean, what: string) => void>());
const { confirm } = vi.hoisted(() => ({ confirm: vi.fn((_message: string) => true) }));
vi.mock("./fns", async (orig) => ({
  ...(await orig<object>()),
  adminMembersFn: async () => { await serverAnswer(); return structuredClone(server.members); },
  adminImportedMembersFn: async () => { await serverAnswer(); return structuredClone(server.imported); },
  adminApplicationsFn: async () => { await serverAnswer(); return structuredClone(server.applications); },
  removeMemberPhotoFn: async ({ data }: { data: Record<string, unknown> }) => {
    server.removed.push(data);
    await serverAnswer();
    for (const row of [...server.members, ...server.imported] as { id: string; avatar_path: string | null; waiting_photos?: { imported: string }[] }[]) {
      if (row.id === (data.member ?? data.imported)) row.avatar_path = null;
      if (data.imported) row.waiting_photos = row.waiting_photos?.filter((p) => p.imported !== data.imported);
    }
  },
}));
vi.mock("@/app/api", () => ({
  postApi: async (path: string, form: FormData) => {
    const file = form.get("file") as File;
    const { file: _, ...fields } = Object.fromEntries(form) as Record<string, string>;
    server.sent.push({ path, file: file.name, ...fields });
    await serverAnswer();
    if (server.fail.delete(file.name)) throw new Error("That didn’t go through.");
    for (const row of [...server.members, ...server.imported] as { id: string; avatar_path: string | null }[]) if (row.id === (fields.member ?? fields.imported)) row.avatar_path = `${row.id}/new.png`;
    return { saved: true };
  },
}));
vi.mock("@/app/resize-image", async (orig) => ({ ...(await orig<object>()), resizeImage: (file: File) => Promise.resolve(file) }));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: guard }));
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: (message: string) => Promise.resolve(confirm(message)) }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { photoPeople, suggestPerson } from "./member-photos";
import { PhotosPanel } from "./PhotosPanel";

const member = (id: string, full_name: string, over: Partial<AdminMember> = {}) => ({ id, full_name, email: `${id}@x.test`, status: "approved", avatar_path: null, waiting_photos: [], ...over }) as AdminMember;
const imported = (id: string, full_name: string, over: Partial<ImportedMember> = {}) => ({ id, full_name, email: `${id}@old.test`, business: "", neighborhood: "", member_since: null, avatar_path: null, ...over }) as ImportedMember;
const png = (name: string) => new File(["x"], name, { type: "image/png" });

const revoked: string[] = [];
beforeEach(() => {
  let n = 0;
  revoked.length = 0;
  Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: (url: string) => { revoked.push(url); } });
  server.members = [member("u1", "Ana Ruiz"), member("u2", "Bea Cole", { avatar_path: "u2/avatar-1.png" }), member("u3", "Cam Doe", { status: "pending" }), member("u4", "Dee Gone", { status: "declined" })];
  server.imported = [imported("L1", "Eve Old")];
  server.applications = [];
  server.sent = []; server.removed = []; server.fail.clear();
  confirm.mockClear(); guard.mockClear();
});
afterEach(cleanup);

const open = async () => { renderWithQueries(<PhotosPanel />); await screen.findByRole("heading", { name: "Add photos" }); };
const choose = (...names: string[]) => fireEvent.change(screen.getByLabelText("Choose photos"), { target: { files: names.map(png) } });
const queue = () => screen.getByRole("list", { name: "Photos to save" });
const item = async (file: string) => (await within(await screen.findByRole("list", { name: "Photos to save" })).findByText(file, { selector: "p" })).closest("li")!;
const who = (li: HTMLElement) => within(li).getByRole("combobox") as HTMLInputElement;
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);
const pick = async (li: HTMLElement, typed: string, name: RegExp) => {
  fireEvent.focus(who(li));
  fireEvent.change(who(li), { target: { value: typed } });
  fireEvent.click(await screen.findByRole("option", { name }));
  await waitFor(() => expect(who(li).value).toMatch(name));
};
const row = (name: string) => within(screen.getByRole("list", { name: "Members and their photos" })).getByRole("heading", { name }).closest("li")!;

describe("the suggestion a file's name makes", () => {
  const people = photoPeople([member("u1", "Ana Ruiz"), member("u2", "Zoë O’Neil-Smith"), member("u3", "Cam"), member("u4", "Jo Lee (Demo)")], [imported("L1", "Ana Ruiz-Vega")]);
  it.each([
    ["zoe_oneil smith 2.JPG", "Zoë O’Neil-Smith"], ["Copy of JoLee-final.png", "Jo Lee (Demo)"], ["IMG_2041.jpg", undefined], ["cam.png", undefined], ["ana.png", undefined],
    ["ana-ruiz.png", "Ana Ruiz"], // one whole name
    ["ana-ruiz-vega.png", undefined], // two people's names are in it: neither is offered
  ])("%s → %s", (file, name) => expect(suggestPerson(file, people)?.name).toBe(name));
});

describe("/admin/photos", () => {
  it("saves several at once, each for the person the admin chose, and sends nothing before that", async () => {
    await open();
    choose("IMG_1.png", "bea-cole.png", "IMG_3.png");
    const first = await item("IMG_1.png");
    await pick(first, "ana", /Ana Ruiz/);
    // A file's name only suggests: it counts once she says yes.
    const second = await item("bea-cole.png");
    expect(who(second).value).toBe("");
    expect(screen.getByText("2 still need a name")).toBeTruthy();
    fireEvent.click(within(second).getByRole("button", { name: "Yes, Bea Cole" }));
    expect(within(second).getByText("Replaces the photo she has now.")).toBeTruthy();
    expect(within(second).getByText("Now")).toBeTruthy();
    const third = await item("IMG_3.png");
    await pick(third, "eve", /Eve Old/);
    expect(within(third).getByText(/only admins see it until she signs up/)).toBeTruthy();
    expect(server.sent).toEqual([]);
    expect(guard).toHaveBeenLastCalledWith(true, "the photos you chose");

    fireEvent.click(screen.getByRole("button", { name: "Save 3 photos" }));
    expect(await screen.findByText("Saved 3 photos.")).toBeTruthy();
    expect(server.sent).toEqual([
      { path: "/api/images", kind: "member-photo", file: "IMG_1.png", member: "u1" },
      { path: "/api/images", kind: "member-photo", file: "bea-cole.png", member: "u2" },
      { path: "/api/images", kind: "member-photo", file: "IMG_3.png", imported: "L1" },
    ]);
    expect(screen.queryByRole("list", { name: "Photos to save" })).toBeNull();
    expect(guard).toHaveBeenLastCalledWith(false, "the photos you chose");
    expect(revoked).toHaveLength(3);
    await waitFor(() => expect(screen.getByText("3 of 4 have one")).toBeTruthy());
    // The page moves the focus on the next frame, after the line is drawn.
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Saved 3 photos."));
  });

  it("offers each person once, everyone but a declined account, by name or email", async () => {
    await open();
    choose("a.png", "b.png");
    const first = await item("a.png");
    await pick(first, "u1@x", /Ana Ruiz/);
    const second = await item("b.png");
    fireEvent.click(within(second).getByRole("button", { name: "Show members" }));
    await waitFor(() => expect(options()).toEqual(["Bea Coleu2@x.test · has a photo", "Cam Doeu3@x.test", "Eve OldL1@old.test · not signed up yet"]));
  });

  it("keeps a photo that failed, with its reason, saves the rest, and tries it again", async () => {
    server.fail.add("ana-ruiz.png");
    await open();
    choose("ana-ruiz.png", "cam-doe.png");
    fireEvent.click(within(await item("ana-ruiz.png")).getByRole("button", { name: "Yes, Ana Ruiz" }));
    fireEvent.click(within(await item("cam-doe.png")).getByRole("button", { name: "Yes, Cam Doe" }));
    fireEvent.click(screen.getByRole("button", { name: "Save 2 photos" }));
    expect(await screen.findByText(/Saved Cam Doe’s photo\. 1 photo couldn’t be saved/)).toBeTruthy();
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(1);
    expect(within(await item("ana-ruiz.png")).getByRole("alert").textContent).toBe("That didn’t go through.");
    fireEvent.click(screen.getByRole("button", { name: "Save 1 photo" }));
    expect(await screen.findByText("Saved Ana Ruiz’s photo.")).toBeTruthy();
  });

  it("says why a file can't be used, never sends it, and leaves one out on request", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("Choose photos"), { target: { files: [new File(["x"], "notes.pdf", { type: "application/pdf" }), png("ok.png")] } });
    const bad = await item("notes.pdf");
    expect((await within(bad).findByRole("alert")).textContent).toBe("Please choose a JPG, PNG or WebP image.");
    expect(within(bad).queryByRole("combobox")).toBeNull();
    expect((screen.getByRole("button", { name: "Save photos" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(bad).getByRole("button", { name: "Leave out notes.pdf" }));
    fireEvent.click(within(await item("ok.png")).getByRole("button", { name: "Leave out ok.png" }));
    expect(screen.queryByRole("list", { name: "Photos to save" })).toBeNull();
    expect(server.sent).toEqual([]);
  });

  it("from a person's own row: shows the photo first, saves it for her, and cancels without sending", async () => {
    await open();
    const picker = () => within(row("Ana Ruiz")).getByLabelText("Add photo for Ana Ruiz");
    fireEvent.change(picker(), { target: { files: [png("x.png")] } });
    const preview = await screen.findByRole("group", { name: "New photo for Ana Ruiz" });
    await waitFor(() => expect(preview.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/));
    fireEvent.click(within(preview).getByRole("button", { name: "Cancel" }));
    expect([screen.queryByRole("group"), server.sent]).toEqual([null, []]);

    fireEvent.change(picker(), { target: { files: [png("y.png")] } });
    const save = await screen.findByRole("button", { name: "Save photo" });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(save);
    expect(await within(row("Ana Ruiz")).findByRole("button", { name: "Remove Ana Ruiz’s photo" })).toBeTruthy();
    expect(server.sent).toEqual([{ path: "/api/images", kind: "member-photo", file: "y.png", member: "u1" }]);
  });

  it("removes a photo only once the admin agrees", async () => {
    await open();
    const remove = () => within(row("Bea Cole")).getByRole("button", { name: "Remove Bea Cole’s photo" });
    confirm.mockReturnValueOnce(false);
    await act(async () => fireEvent.click(remove()));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Remove Bea Cole’s photo? It is deleted"));
    expect(server.removed).toEqual([]);
    fireEvent.click(remove());
    expect(await screen.findByText("Removed Bea Cole’s photo.")).toBeTruthy();
    expect(server.removed).toEqual([{ member: "u2", confirm: true }]);
    await waitFor(() => expect(within(row("Bea Cole")).queryByRole("button")).toBeNull());
  });

  it("shows the photo still waiting for a member who hasn't signed in, and takes it away", async () => {
    server.members.push(member("u5", "Fay Moss", { status: "pending", waiting_photos: [{ imported: "L9", path: "waiting-9/avatar-1.png" }] }));
    await open();
    expect(screen.getByText("2 of 5 have one")).toBeTruthy();
    const waits = within(row("Fay Moss")).getByRole("group", { name: "Photo waiting for Fay Moss" });
    expect(waits.querySelector("img")?.getAttribute("src")).toBe("/media/avatars/waiting-9/avatar-1.png");
    expect(within(row("Fay Moss")).getByLabelText("Add photo for Fay Moss")).toBeTruthy();
    fireEvent.click(within(waits).getByRole("button", { name: "Remove the photo waiting for Fay Moss" }));
    await waitFor(() => expect(within(row("Fay Moss")).queryByRole("group")).toBeNull());
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Remove the photo waiting for Fay Moss?"));
    expect(server.removed).toEqual([{ imported: "L9", confirm: true }]);
  });

  it("takes a photo for an approved applicant who hasn't signed up, says what happens to it, and lists no other application", async () => {
    const application = (id: string, full_name: string, over: object = {}) => ({ id, full_name, email: `${id}@x.test`, status: "approved", photo_path: null, awaits_account: true, ...over });
    server.applications.push(application("a1", "Gia Holt"), application("a2", "Ida Lane", { photo_path: "waiting-2/avatar-1.png" }), application("a3", "Pia Pending", { status: "pending", awaits_account: false }),
      application("a4", "Dot Declined", { status: "declined", photo_path: "waiting-4/avatar-1.png" }));
    await open();
    expect(screen.queryByRole("heading", { name: "Pia Pending" })).toBeNull();
    expect(within(row("Gia Holt")).getByText("Not signed up yet")).toBeTruthy();
    // No longer approved, so only to take away: nothing can be chosen for her, from her row or the list.
    expect(within(row("Dot Declined")).getByRole("button", { name: "Remove Dot Declined’s photo" })).toBeTruthy();
    expect(within(row("Dot Declined")).queryByLabelText(/Replace/)).toBeNull();
    choose("gia-holt.png", "dot-declined.png");
    const dot = await item("dot-declined.png");
    expect(within(dot).queryByRole("button", { name: /^Yes/ })).toBeNull();
    fireEvent.click(within(dot).getByRole("button", { name: "Leave out dot-declined.png" }));
    const li = await item("gia-holt.png");
    fireEvent.click(within(li).getByRole("button", { name: "Yes, Gia Holt" }));
    expect(within(li).getByText(/Then her account page asks her if it is her/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save 1 photo" }));
    expect(await screen.findByText("Saved Gia Holt’s photo.")).toBeTruthy();
    expect(server.sent).toEqual([{ path: "/api/images", kind: "member-photo", file: "gia-holt.png", application: "a1" }]);
    fireEvent.click(within(row("Ida Lane")).getByRole("button", { name: "Remove Ida Lane’s photo" }));
    expect(await screen.findByText("Removed Ida Lane’s photo.")).toBeTruthy();
    expect(server.removed).toEqual([{ application: "a2", confirm: true }]);
  });

  it("finds people by search and by whether they have a photo", async () => {
    await open();
    const names = () => within(screen.getByRole("list", { name: "Members and their photos" })).getAllByRole("heading").map((h) => h.textContent);
    expect(names()).toEqual(["Ana Ruiz", "Bea Cole", "Cam Doe", "Eve Old"]);
    fireEvent.change(screen.getByLabelText("Find someone"), { target: { value: "old.test" } });
    expect(names()).toEqual(["Eve Old"]);
    expect(within(row("Eve Old")).getByText("Not signed up yet")).toBeTruthy();
  });
});
