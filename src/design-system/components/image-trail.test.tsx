// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ImageTrail } from "./image-trail";

/** matchMedia that answers the trail's two queries from the given device traits. */
function stubDevice({ finePointer, reducedMotion }: { finePointer: boolean; reducedMotion: boolean }) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reducedMotion : query.includes("pointer: fine") ? finePointer : false,
    media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ImageTrail", () => {
  it("emits no images in server markup", () => {
    const html = renderToString(<ImageTrail />);
    expect(html).not.toContain("<img");
  });

  it("renders no images for a coarse pointer", async () => {
    stubDevice({ finePointer: false, reducedMotion: false });
    render(<ImageTrail />);
    await act(async () => {});
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });

  it("renders no images when reduced motion is requested", async () => {
    stubDevice({ finePointer: true, reducedMotion: true });
    render(<ImageTrail />);
    await act(async () => {});
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });

  it("renders 96px SVG stars on the client for a fine, hovering pointer", async () => {
    stubDevice({ finePointer: true, reducedMotion: false });
    render(<ImageTrail count={6} />);
    await act(async () => {});
    const images = Array.from(document.querySelectorAll("img"));
    expect(images).toHaveLength(6);
    for (const img of images) {
      expect(img.getAttribute("width")).toBe("96");
      expect(img.getAttribute("height")).toBe("96");
      expect(img.getAttribute("src")).toMatch(/trail-star-[a-z]+\.svg$|^data:image\/svg\+xml/);
    }
  });

  it("portals to <body>, so a transformed ancestor (the route-in animation) never becomes its containing block", async () => {
    stubDevice({ finePointer: true, reducedMotion: false });
    render(<div style={{ transform: "translateY(8px)" }} data-testid="route"><ImageTrail count={2} /></div>);
    await act(async () => {});
    const trail = document.querySelector(".image-trail")!;
    expect(trail.parentElement).toBe(document.body);
  });

  it("draws hard-edged stars: no glow or shadow, and never see-through (owner's request, 2026-12-24)", async () => {
    const css = readFileSync("src/design-system/styles/theme.css", "utf8");
    expect(css.match(/\.image-trail-item \{[^}]*\}/)![0]).not.toMatch(/(filter|box-shadow):/);

    stubDevice({ finePointer: true, reducedMotion: false });
    vi.stubGlobal("requestAnimationFrame", (paint: FrameRequestCallback) => { paint(0); return 0; });
    render(<ImageTrail count={2} />);
    await act(async () => {});
    const animate = vi.fn();
    for (const img of document.querySelectorAll("img")) Object.assign(img, { animate, getAnimations: () => [] });
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 200, clientY: 200 }));
    expect(animate).toHaveBeenCalledOnce();
    const frames = animate.mock.calls[0]![0] as Keyframe[];
    expect(frames.flatMap((f) => (f.opacity === undefined ? [] : [f.opacity]))).toEqual([1, 1]);
  });

  it("drops several stars along a quick move, and one where the pointer comes in", async () => {
    stubDevice({ finePointer: true, reducedMotion: false });
    vi.stubGlobal("requestAnimationFrame", (paint: FrameRequestCallback) => { paint(0); return 0; });
    render(<ImageTrail />);
    await act(async () => {});
    const animate = vi.fn();
    for (const img of document.querySelectorAll("img")) Object.assign(img, { animate, getAnimations: () => [] });
    const starsFor = (clientX: number) => {
      animate.mockClear();
      window.dispatchEvent(new MouseEvent("pointermove", { clientX, clientY: 200 }));
      return animate.mock.calls.length;
    };
    expect(starsFor(200)).toBe(1); // in from outside
    expect(JSON.stringify(animate.mock.calls)).not.toMatch(/NaN|Infinity/);
    expect(starsFor(203)).toBe(0); // hardly moved
    expect(starsFor(210)).toBe(2);
    expect(starsFor(260)).toBe(3); // never more in a frame
    expect(starsFor(900)).toBe(1); // left and came back elsewhere
  });
});
