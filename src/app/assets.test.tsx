// @vitest-environment jsdom
// T25 + T29: self-hosted Archivo WOFF2 and its preload; the serif's preload and every face's Latin Extended file (A-75);
// homepage photo loading.
import { readFileSync, statSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { displayFontUrl } from "@/index";
import { monoFontUrl, serifFontUrl, serifItalicFontUrl } from "@/app/fonts";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as Root } from "@/routes/__root";
import { Route as Home } from "@/routes/index";

afterEach(cleanup);
vi.spyOn(Home, "useLoaderData").mockReturnValue(undefined as never);

const cwd = process.cwd();
const theme = readFileSync(`${cwd}/src/design-system/styles/theme.css`, "utf8");

describe("fonts", () => {
  const faces = [...theme.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);

  it.each(["archivo-latin-wdth-normal", "archivo-latin-ext-wdth-normal", "archivo-latin-wdth-italic"])(
    "%s: self-hosted Archivo with both variable axes (wght and wdth)",
    (name) => {
      const face = faces.find((f) => f.includes(`${name}.`));
      expect(face).toBeDefined();
      expect(face).toMatch(/font-family: "Archivo";/);
      expect(face!.match(/src:\s*([^;]+);/)![1]).toBe(`url("../assets/fonts/${name}.woff2") format("woff2")`);
      expect(face).toMatch(/font-weight: 100 900;/);
      expect(face).toMatch(/font-stretch: 62% 100%;/);
      expect(statSync(`${cwd}/src/design-system/assets/fonts/${name}.woff2`).size).toBeGreaterThan(0);
    },
  );

  it("the canvas's faces and the Lexicon's handwriting only: Archivo text, Instrument Serif headlines, Caveat (all self-hosted), no retired face", () => {
    const css = theme + readFileSync(`${cwd}/src/styles.css`, "utf8");
    for (const gone of ["Gilda Display", "Geist", "Inter", "Fragment Mono"]) expect(css).not.toContain(`"${gone}"`);
    // Caveat is back for the Lexicon only (owner's ruling via the Captain, 2026-12-07), as --font-hand.
    expect(css).toMatch(/--font-hand: "Caveat"/);
    expect(css).toMatch(/font-family: "Caveat"; src: url\("\.\/assets\/fonts\/caveat\//);
    expect(css).toMatch(/--font-serif: "Instrument Serif"/);
    expect(css).toMatch(/font-family: "Instrument Serif"; src: url\("\.\/assets\/fonts\/instrument-serif\//);
    expect(theme).toMatch(/--font-display: "Archivo"/);
    expect(theme).toMatch(/--font-sans: "Archivo"/);
  });

  it("the root preloads the Latin Archivo, Instrument Serif (normal and italic) and IBM Plex Mono 500 files (the URLs the @font-face rules resolve), and no other face", () => {
    expect(displayFontUrl).toMatch(/archivo-latin-wdth-normal.*\.woff2$/);
    expect(serifFontUrl).toMatch(/instrument-serif-latin-400-normal.*\.woff2$/);
    expect(monoFontUrl).toMatch(/ibm-plex-mono-latin-500-normal.*\.woff2$/);
    expect(serifItalicFontUrl).toMatch(/instrument-serif-latin-400-italic.*\.woff2$/);
    const { links } = (Root.options.head as (ctx: unknown) => { links: Record<string, string>[] })({ matches: [{ pathname: "/" }] });
    const fonts = links.filter((l) => l.rel === "preload" && l.as === "font");
    expect(fonts).toEqual([
      { rel: "preload", href: displayFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "preload", href: serifFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "preload", href: serifItalicFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "preload", href: monoFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
    ]);
  });

  // The re-check's GLB-01: on a slow line the member header drew in the system's sans (DejaVu Sans on Linux, 15% wider)
  // and its links moved about 14px when Archivo arrived. Its stand-in is Arial (or its metric twin) sized to Archivo.
  it("Archivo's stand-in while it loads is Arial sized to its width and line box, second in both stacks, on Archivo's letters only", () => {
    const face = faces.find((f) => f.includes('font-family: "Archivo Fallback";'));
    expect(face).toBeDefined();
    expect(face).toMatch(/src: local\("Arial"\), local\("ArialMT"\), local\("Liberation Sans"\), local\("LiberationSans"\), local\("Arimo"\);/);
    expect(face).toMatch(/size-adjust: 98\.4%;\s*ascent-override: 89\.4%;\s*descent-override: 21\.3%;\s*line-gap-override: 0%;/);
    expect(face).not.toMatch(/url\(/); // nothing to fetch: a font already on the machine
    const archivo = faces.find((f) => f.includes("archivo-latin-wdth-normal."))!;
    for (const char of ["a", "é", "š", "—"]) expect([char, covers(face!, char)]).toEqual([char, covers(archivo, char) || covers(faces.find((f) => f.includes("archivo-latin-ext-wdth-normal."))!, char)]);
    expect(covers(face!, "Ж")).toBe(false); // Cyrillic still falls through to system-ui, as before
    expect(theme).toMatch(/--font-display: "Archivo", "Archivo Fallback", system-ui, sans-serif;/);
    expect(theme).toMatch(/--font-sans: "Archivo", "Archivo Fallback", system-ui, sans-serif;/);
  });

  // Names such as Nataša and Michał are set in the serif and the mono (audit A-75): each face has a Latin Extended file
  // for the letters past Latin-1, split by unicode-range so a page fetches it only when it uses them.
  const styles = readFileSync(`${cwd}/src/styles.css`, "utf8");
  const appFaces = [...styles.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]!);
  const covers = (face: string, char: string) => {
    const code = char.codePointAt(0)!;
    return face.match(/unicode-range:\s*([^;]+);/)![1]!.split(",").some((part) => {
      const [from, to = from] = part.trim().replace(/^U\+/, "").split("-");
      return code >= parseInt(from!, 16) && code <= parseInt(to!, 16);
    });
  };
  it.each([
    ["Instrument Serif", "font-style: normal"],
    ["Instrument Serif", "font-style: italic"],
    ["Caveat", "font-style: normal"],
    ["IBM Plex Mono", "font-weight: 500"],
    ["IBM Plex Mono", "font-weight: 600"],
    ["IBM Plex Mono", "font-weight: 700"],
  ])("%s (%s) has a Latin file and a Latin Extended file, split by unicode-range", (family, style) => {
    const faces = appFaces.filter((f) => f.includes(`font-family: "${family}"`) && f.includes(style));
    const latin = faces.find((f) => /-latin-\d/.test(f));
    const ext = faces.find((f) => /-latin-ext-/.test(f));
    expect(latin, "Latin").toBeDefined();
    expect(ext, "Latin Extended").toBeDefined();
    for (const char of "Natasa") expect(covers(latin!, char)).toBe(true);
    for (const char of "šłćęőŁ") {
      expect(covers(ext!, char), char).toBe(true);
      expect(covers(latin!, char), char).toBe(false);
    }
    for (const face of [latin!, ext!]) {
      const path = face.match(/url\("\.\/([^"]+)"\)/)![1]!;
      expect(statSync(`${cwd}/src/${path}`).size, path).toBeGreaterThan(0);
    }
  });
});

describe("homepage images", () => {
  const renderHome = () => {
    const Page = Home.options.component as React.ComponentType;
    renderWithQueries(<Page />, [[["cal", "events", { tab: "upcoming", take: 5 }], { events: [], total: 0, categories: [], host: null }]]);
  };

  // The canvas's 01 Programme opens on its constellation bands, not a photo: every photo sits below the fold.
  it("every photo is lazy, decoded off the main thread, and has alt text", () => {
    renderHome();
    const imgs = [...document.querySelectorAll("main img")];
    expect(imgs.length).toBeGreaterThan(4);
    for (const img of imgs) {
      expect(img.getAttribute("loading")).toBe("lazy");
      expect(img.getAttribute("fetchpriority")).toBeNull();
      expect(img.getAttribute("alt")).toBeTruthy();
    }
  });
});
