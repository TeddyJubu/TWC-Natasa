// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { encodeQr, qrPath } from "@/index";
import { rememberSiteUrl } from "@/app/site-url";
import { contrast } from "@/test/contrast";
import { ProfileShare } from "./ProfileShare";
import { layout, profileUrl, qrSvg } from "./qr-image";

afterEach(() => {
  cleanup();
  rememberSiteUrl(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const URL_OF_ROSA = "https://club.example/members/rosa-diaz-12";
const open = (props: Partial<React.ComponentProps<typeof ProfileShare>> = {}) => {
  rememberSiteUrl("https://club.example/");
  render(<ProfileShare name="Rosa Diaz" catalogueNumber={12} slug="rosa-diaz-12" {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  return screen.getByRole("dialog", { name: "Share Rosa Diaz’s profile" });
};
/** Captures what download() hands the browser: each Blob and the file name its link carries. */
const captureDownloads = () => {
  const saved: { blob: Blob; name: string }[] = [];
  let last: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { last = b as Blob; return "blob:fixture"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push({ blob: last!, name: this.download }); });
  return saved;
};

describe("profileUrl", () => {
  it("is /members/<slug> on the site's own origin, never a host of its own", () => {
    rememberSiteUrl("https://club.example/");
    expect(profileUrl("rosa-diaz-12")).toBe(URL_OF_ROSA);
    expect(profileUrl("rosa diaz/12", "https://other.example")).toBe("https://other.example/members/rosa%20diaz%2F12");
    rememberSiteUrl(undefined);
    expect(profileUrl("a-1")).toBe(`${location.origin}/members/a-1`);
  });
});

describe("ProfileShare", () => {
  it("opens from one Share button into a dialog with her link, its QR code, and the members-only line", () => {
    const dialog = open();
    expect(within(dialog).getByText(/Only signed-in members who can see her in the directory can open her page: anyone else who follows the link is told the page isn’t there\./)).toBeTruthy();
    expect((within(dialog).getByLabelText("Profile link") as HTMLInputElement).value).toBe(URL_OF_ROSA);
    const qr = within(dialog).getByRole("img", { name: `QR code for ${URL_OF_ROSA}` });
    expect(qr.querySelector("path")!.getAttribute("d")).toBe(qrPath(encodeQr(URL_OF_ROSA)));
    const caption = dialog.querySelector("figcaption")!;
    expect(caption.textContent).toBe("Rosa DiazStar #12");
    expect(caption.querySelector(".font-serif.italic")!.textContent).toBe("Rosa Diaz");
    expect(caption.querySelector(".font-plex")!.textContent).toBe("Star #12");
  });

  it("drops the star line when she has no number, never a stand-in", () => {
    const dialog = open({ catalogueNumber: undefined });
    expect(dialog.querySelector("figcaption")!.textContent).toBe("Rosa Diaz");
    expect(dialog.textContent).not.toMatch(/Star #/);
  });

  it("copies the link and says so; where it can't, selects the link and says that", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toBe("Link copied."));
    expect(writeText).toHaveBeenCalledWith(URL_OF_ROSA);

    writeText.mockRejectedValue(new Error("denied"));
    const select = vi.spyOn(HTMLInputElement.prototype, "select");
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toMatch(/Couldn't copy it here/));
    expect(select).toHaveBeenCalled();
  });

  it("saves an SVG of the code with her name and star number, named for her page", async () => {
    const saved = captureDownloads();
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Download SVG" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe("rosa-diaz-12-qr.svg");
    expect(saved[0].blob.type).toBe("image/svg+xml");
    const svg = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(r.result as string); r.readAsText(saved[0].blob); });
    expect(svg).toContain(`d="${qrPath(encodeQr(URL_OF_ROSA))}"`);
    expect(svg).toContain(">Rosa Diaz</text>");
    expect(svg).toContain(">STAR #12</text>");
    expect(within(dialog).getByRole("status").textContent).toBe("QR code saved as SVG.");
  });

  it("says so when the browser can't draw the PNG, and saves nothing", async () => {
    const saved = captureDownloads();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Download PNG" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toBe("This browser can't make the PNG: save the SVG instead."));
    expect(saved).toEqual([]);
  });

  it("offers the device's share sheet only where there is one", async () => {
    expect(within(open()).queryByRole("button", { name: "Share via…" })).toBeNull();
    cleanup();
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    fireEvent.click(within(open()).getByRole("button", { name: "Share via…" }));
    expect(share).toHaveBeenCalledWith({ title: "Rosa Diaz, The Women’s Collective", url: URL_OF_ROSA });
  });

  it("closes on Escape and on its labelled close button", () => {
    let dialog = open();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    dialog = screen.getByRole("dialog", { name: "Share Rosa Diaz’s profile" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("qrSvg", () => {
  it("escapes her name, keeps the code black on white and the caption ink (AA at any size)", () => {
    const svg = qrSvg(URL_OF_ROSA, "Ana & <Lu>", 3);
    expect(svg).toContain(">Ana &#38; &#60;Lu&#62;</text>");
    expect(svg).not.toContain("<Lu>");
    expect(svg).toMatch(/fill="#000000" d="M/);
    expect(svg).toContain('<rect width=');
    expect(contrast("#151414", "#ffffff")).toBeGreaterThan(7);
    expect(contrast("#525a66", "#ffffff")).toBeGreaterThan(4.5);
  });

  it("carries the page's font faces when given, and shrinks a long name to the code's width", () => {
    expect(qrSvg(URL_OF_ROSA, "Rosa", 1, "@font-face{font-family:x}")).toContain("<style>@font-face{font-family:x}</style>");
    const code = encodeQr(URL_OF_ROSA);
    expect(layout(code, "Rosa", "").nameSize).toBe(44);
    expect(layout(code, "Alexandra Konstantinopoulou-Vanderbilt", "Star #1").nameSize).toBeLessThan(44);
  });
});
