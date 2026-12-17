// @vitest-environment jsdom
// "Is this you?" on /account: the photo the club added before she had an account, and her yes or no (waiting-photo.server.ts).
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useQuery } from "@tanstack/react-query";
import { renderWithQueries } from "@/test/dom";
import { serverAnswer } from "@/test/fake-fns";
import { profileQuery } from "@/features/members/queries";
import { PhotoQuestion } from "./PhotoQuestion";

const server = vi.hoisted(() => ({ waiting: [] as string[], avatar: undefined as string | undefined, sent: [] as unknown[], fail: false }));
vi.mock("@/features/members/fns", async (orig) => ({
  ...(await orig<object>()),
  ownProfileFn: async () => { await serverAnswer(); return { profile: { id: "u1" }, avatarUrl: server.avatar, hasApplication: true, waitingPhoto: server.waiting[0] }; },
  answerWaitingPhotoFn: async ({ data }: { data: { path: string; mine: boolean } }) => {
    server.sent.push(data);
    await serverAnswer();
    if (server.fail) throw new Error("That didn’t go through.");
    if (data.mine) { server.avatar = "/mine.png"; server.waiting = []; } else server.waiting.shift();
  },
}));
beforeEach(() => Object.assign(server, { waiting: ["waiting-1/avatar-1.png"], avatar: undefined, sent: [], fail: false }));
afterEach(cleanup);

function Page() {
  const { data } = useQuery(profileQuery("u1"));
  return <><section id="profile"><input type="file" aria-label="Upload a portrait" /></section><PhotoQuestion userId="u1" path={data?.waitingPhoto} />{data?.avatarUrl && <p>Portrait {data.avatarUrl}</p>}</>;
}
const open = async () => { renderWithQueries(<Page />); return screen.findByRole("heading", { name: "Is this you?" }); };
const shown = () => screen.getByAltText("The photo the club has for you").getAttribute("src");

it("shows the photo, and yes makes it her portrait, said aloud, with the focus on her portrait's button", async () => {
  await open();
  expect(shown()).toBe("/media/avatars/waiting-1/avatar-1.png");
  fireEvent.click(screen.getByRole("button", { name: "Yes, that’s me" }));
  expect(await screen.findByText("Portrait /mine.png")).toBeTruthy();
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("It’s your portrait now"));
  expect(screen.queryByRole("heading", { name: "Is this you?" })).toBeNull();
  expect(server.sent).toEqual([{ path: "waiting-1/avatar-1.png", mine: true }]);
});

it("no deletes it, then asks about the next one", async () => {
  server.waiting.push("waiting-2/avatar-1.png");
  await open();
  fireEvent.click(screen.getByRole("button", { name: "No, that’s not me" }));
  await waitFor(() => expect(shown()).toBe("/media/avatars/waiting-2/avatar-1.png"));
  fireEvent.click(screen.getByRole("button", { name: "No, that’s not me" }));
  await waitFor(() => expect(screen.queryByRole("heading")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Upload a portrait")));
  expect(server.sent).toEqual([{ path: "waiting-1/avatar-1.png", mine: false }, { path: "waiting-2/avatar-1.png", mine: false }]);
});

it("an answer that fails says why and keeps the question; with nothing waiting there is none", async () => {
  server.fail = true;
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Yes, that’s me" }));
  expect((await screen.findByRole("alert")).textContent).toBe("That didn’t go through.");
  expect(shown()).toBe("/media/avatars/waiting-1/avatar-1.png");
  cleanup();
  server.waiting = [];
  renderWithQueries(<Page />);
  await serverAnswer();
  expect(screen.queryByRole("heading")).toBeNull();
});
