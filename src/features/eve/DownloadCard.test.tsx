// @vitest-environment jsdom
// A download card in Eve's chat: it shows what the server said the file is, and Download fetches the file in the
// admin's own browser from the page's own download, with the page's filter.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DownloadOffer } from "./download-file";
import { csvShape } from "./download-file";

const page = vi.hoisted(() => ({ downloadCsv: vi.fn(async () => {}), downloadFormCsv: vi.fn(async () => {}), adminCalRsvpsFn: vi.fn() }));
vi.mock("@/features/admin/mutations", () => ({ downloadCsv: page.downloadCsv }));
vi.mock("@/features/forms/queries", () => ({ downloadFormCsv: page.downloadFormCsv }));
vi.mock("@/features/cal/fns", () => ({ adminCalRsvpsFn: page.adminCalRsvpsFn }));
import { DownloadCard } from "./DownloadCard";

const offer = (over: Partial<DownloadOffer> = {}): DownloadOffer => ({
  id: "d1", label: "The members", name: "twc-members-2099-01-01.csv", rows: 1234, columns: 9, madeAt: "2099-01-01T00:00:00.000Z", request: { kind: "members" }, ...over,
});
let saved: { blob: Blob; name: string }[];
const textOf = (blob: Blob) => new Promise<string>((done) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.readAsText(blob); });

beforeEach(() => {
  saved = [];
  let last: Blob | undefined;
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (blob: Blob) => { last = blob; return "blob:x"; }, revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push({ blob: last!, name: this.download }); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); page.downloadCsv.mockClear(); page.downloadFormCsv.mockClear(); });

describe("Eve's download card", () => {
  it("says what the file is, and downloads it through the page's own function when pressed", async () => {
    const dismiss = vi.fn();
    render(<DownloadCard offer={offer()} onDismiss={dismiss} />);
    const card = screen.getByRole("region", { name: "Download: The members" });
    expect(screen.getByText("File").nextElementSibling!.textContent).toBe("twc-members-2099-01-01.csv");
    expect(screen.getByText("Rows").nextElementSibling!.textContent).toBe("1,234");
    expect(screen.getByText("Columns").nextElementSibling!.textContent).toBe("9");
    expect(card.textContent).toContain("Download reads it again");
    expect(page.downloadCsv).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download twc-members-2099-01-01.csv" }));
    await screen.findByText("Downloaded twc-members-2099-01-01.csv.");
    expect(page.downloadCsv).toHaveBeenCalledWith("members");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss the download: The members" }));
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("downloads a form's answers by its id", async () => {
    render(<DownloadCard offer={offer({ label: "The answers to “Salon”", request: { kind: "form_answers", id: "demo0001" } })} onDismiss={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Download / }));
    await waitFor(() => expect(page.downloadFormCsv).toHaveBeenCalledWith("demo0001"));
  });

  it("makes the RSVP CSV from the page's read, with the page's Show filter and its file name", async () => {
    page.adminCalRsvpsFn.mockResolvedValue([
      { uid: "r1", name: "Rosa", email: "rosa@x.test", status: "GOING", plusOnes: 0, note: "", updatedAt: "2099-01-01" },
      { uid: "r2", name: "Mo", email: "mo@x.test", status: "MAYBE", plusOnes: 0, note: "", updatedAt: "2099-01-01" },
    ]);
    render(<DownloadCard offer={offer({ name: "supper-rsvps.csv", rows: 1, columns: 6, request: { kind: "rsvps", uid: "e1", slug: "supper", business: "club", status: "MAYBE" } })} onDismiss={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Download supper-rsvps.csv" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(page.adminCalRsvpsFn).toHaveBeenCalledWith({ data: { uid: "e1", business: "club" } });
    expect(saved[0]!.name).toBe("supper-rsvps.csv");
    const csv = await textOf(saved[0]!.blob);
    expect(csvShape(csv)).toEqual({ rows: 1, columns: 6 });
    expect(csv).toContain("mo@x.test");
    expect(csv).not.toContain("rosa@x.test");
  });

  it("fetches an attachment from the Mail page's own route, and shows its refusal", async () => {
    const fetch = vi.fn(async () => new Response("bytes", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    render(<DownloadCard offer={offer({ label: "The attachment “cv.pdf”", name: "cv.pdf", rows: undefined, columns: undefined, size: 2_400_000, request: { kind: "mail_attachment", message: "m/1", part: "1" } })} onDismiss={() => {}} />);
    expect(screen.queryByText("Rows")).toBeNull();
    expect(screen.getByText("Size").nextElementSibling!.textContent).toBe("2.4 MB");
    fireEvent.click(screen.getByRole("button", { name: "Download cv.pdf" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(fetch).toHaveBeenCalledWith("/api/gmail/attachment/m%2F1/1", { credentials: "same-origin" });
    expect(saved[0]!.name).toBe("cv.pdf");
    fetch.mockResolvedValueOnce(new Response("Not found.", { status: 404 }));
    fireEvent.click(screen.getByRole("button", { name: "Download cv.pdf" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Not found.");
  });
});
