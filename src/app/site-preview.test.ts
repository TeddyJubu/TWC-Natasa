// Whether the private preview (SITE_PIN) is on, as pages read it at run time (src/app/site-preview.ts): launch is
// unsetting SITE_PIN and a restart, so nothing here may be fixed at build.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sitePinOn } from "@/server/config";
import { previewOn, rememberPreview } from "./site-preview";

afterEach(() => {
  rememberPreview(undefined);
  vi.unstubAllEnvs();
});

describe("sitePinOn", () => {
  it("is on exactly while SITE_PIN is set, read per call", () => {
    vi.stubEnv("SITE_PIN", "1234");
    expect(sitePinOn()).toBe(true);
    vi.stubEnv("SITE_PIN", "");
    expect(sitePinOn()).toBe(false);
    expect(sitePinOn({})).toBe(false);
  });
});

describe("previewOn", () => {
  it("follows what the server handed the page", () => {
    rememberPreview(false);
    expect(previewOn()).toBe(false);
    rememberPreview(true);
    expect(previewOn()).toBe(true);
  });

  it("assumes the preview where nothing says, so the open pages stay bare by default", () => {
    rememberPreview(undefined);
    expect(previewOn()).toBe(true);
    rememberPreview("no");
    expect(previewOn()).toBe(true);
  });
});
