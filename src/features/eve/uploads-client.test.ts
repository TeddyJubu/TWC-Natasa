// The chat's browser half: each kind shrinks with the page's own resize options and checks, and goes through that
// page's upload route marked for Eve, so the server stages it instead of applying it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FEED_RESIZE, LOGO_RESIZE, PORTRAIT_RESIZE } from "@/app/resize-image";

const mocks = vi.hoisted(() => ({
  resizeImage: vi.fn(async (file: File, _options?: unknown) => file),
  postApi: vi.fn(async () => ({ id: "a".repeat(32), kind: "member-photo", bytes: 1, width: 2, height: 2 })),
}));
vi.mock("@/app/resize-image", async (orig) => ({ ...(await orig<object>()), resizeImage: mocks.resizeImage }));
vi.mock("@/app/api", () => ({ postApi: mocks.postApi }));

import { notAPicture, PICTURE_ACCEPT, prepareUpload, sendUpload } from "./uploads-client";

beforeEach(() => { mocks.resizeImage.mockClear(); mocks.resizeImage.mockImplementation(async (file: File) => file); mocks.postApi.mockClear(); });
const file = (name: string, type: string, bytes = 4) => new File([new Uint8Array(bytes)], name, { type });

describe("preparing a picture", () => {
  it("uses each page's own size: portraits 1600, covers 2048, logos 512 keeping transparency", async () => {
    const photo = file("her.jpg", "image/jpeg");
    const cover = file("cover.png", "image/png");
    const logo = file("logo.webp", "image/webp");
    await prepareUpload(photo, "member-photo");
    await prepareUpload(cover, "event-cover");
    await prepareUpload(logo, "neighborhood-logo");
    expect(mocks.resizeImage.mock.calls.map(([, options]) => options)).toEqual([PORTRAIT_RESIZE, FEED_RESIZE, LOGO_RESIZE]);
    expect(PORTRAIT_RESIZE).toEqual({ maxEdge: 1600 });
    expect(FEED_RESIZE).toEqual({ maxEdge: 2048 });
    expect(LOGO_RESIZE).toEqual({ maxEdge: 512, keepAlpha: true });
  });

  it("refuses what the pages refuse before anything is sent", async () => {
    await expect(prepareUpload(file("x.gif", "image/gif"), "member-photo")).rejects.toThrow("Please choose a JPG, PNG or WebP image.");
    await expect(prepareUpload(file("x.jpg", "image/jpeg"), "neighborhood-logo")).rejects.toThrow("Please choose a PNG or WebP logo.");
    mocks.resizeImage.mockResolvedValueOnce(file("big.jpg", "image/jpeg", 5 * 1024 * 1024 + 1));
    await expect(prepareUpload(file("big.jpg", "image/jpeg"), "event-cover")).rejects.toThrow("That image is over 5 MB. Please choose a smaller one.");
    mocks.resizeImage.mockResolvedValueOnce(file("big.png", "image/png", 2 * 1024 * 1024 + 1));
    await expect(prepareUpload(file("big.png", "image/png"), "neighborhood-logo")).rejects.toThrow("That logo is over 2 MB. Please choose a smaller one.");
  });
});

describe("sending it", () => {
  it("goes through /api/images for a member photo or event cover, and the neighborhood-logo route for a logo", async () => {
    const photo = file("her.jpg", "image/jpeg");
    await sendUpload(photo, "member-photo");
    const photoForm = mocks.postApi.mock.calls[0]! as unknown as [string, FormData];
    expect(photoForm[0]).toBe("/api/images");
    expect(Object.fromEntries(photoForm[1] as unknown as Iterable<[string, unknown]>)).toMatchObject({ eve: "1", kind: "member-photo", file: photo });
    await sendUpload(file("cover.jpg", "image/jpeg"), "event-cover");
    const coverForm = mocks.postApi.mock.calls[1]! as unknown as [string, FormData];
    expect(coverForm[0]).toBe("/api/images");
    expect((coverForm[1] as FormData).get("kind")).toBe("event-cover");
    await sendUpload(file("logo.png", "image/png"), "neighborhood-logo");
    const logoForm = mocks.postApi.mock.calls[2]! as unknown as [string, FormData];
    expect(logoForm[0]).toBe("/api/neighborhood-logos");
    expect((logoForm[1] as FormData).get("eve")).toBe("1");
    expect((logoForm[1] as FormData).has("slug")).toBe(false);
    expect(PICTURE_ACCEPT).toBe("image/jpeg,image/png,image/webp");
    expect(notAPicture(file("a.webp", "image/webp"))).toBeUndefined();
    expect(notAPicture(file("notes.pdf", "application/pdf"))).toBe("Please choose a JPG, PNG or WebP image.");
  });
});
