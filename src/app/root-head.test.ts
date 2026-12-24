// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";


import { Route } from "@/routes/__root";
import { coverImage, siteSeo } from "@/app/seo";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

type Tag = Record<string, string>;
const head = (pathnames: string[]) =>
  (Route.options.head as (ctx: unknown) => { meta: Tag[]; links: Tag[] })({
    matches: pathnames.map((pathname) => ({ pathname })),
  });
const metaContent = (meta: Tag[], key: string) =>
  meta.find((m) => m.property === key || m.name === key)?.content;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("root head", () => {
  it("sets a real default title and description, and no @Lovable twitter:site", () => {
    rememberSiteUrl("");
    const { meta } = head(["/"]);
    expect(meta.find((m) => "title" in m)?.title).toBe("The Women’s Collective — Brooklyn, Queens and Manhattan");
    expect(metaContent(meta, "description")).toBe(
      "A community for women founders, entrepreneurs, creatives, freelancers, professionals, and neighbors across Brooklyn, Queens and Manhattan.",
    );
    expect(metaContent(meta, "twitter:site")).toBeUndefined();
  });

  it("emits no canonical, og:url or og:image when APP_URL is unset", () => {
    rememberSiteUrl("");
    const { meta, links } = head(["/", "/about"]);
    expect(links.find((l) => l.rel === "canonical")).toBeUndefined();
    expect(metaContent(meta, "og:url")).toBeUndefined();
    expect(metaContent(meta, "og:image")).toBeUndefined();
  });

  it("emits nothing when APP_URL is invalid", () => {
    rememberSiteUrl("thewomenscollective.nyc");
    const { meta, links } = head(["/", "/about"]);
    expect(links.find((l) => l.rel === "canonical")).toBeUndefined();
    expect(metaContent(meta, "og:url")).toBeUndefined();
    expect(metaContent(meta, "og:image")).toBeUndefined();
  });

  it("gives an event with its own cover that picture and its title, and none of the logo's size or kind", () => {
    const matches = [{ pathname: "/" }, { pathname: "/events/supper", loaderData: { event: { title: "Supper", coverSrc: "/media/supper.webp" } } }];
    const tags = siteSeo("https://example.com", "/events/supper", coverImage(matches, "https://example.com")!).meta;
    expect(tags.filter((t) => /image/.test("property" in t ? t.property : t.name))).toEqual([
      { property: "og:image", content: "https://example.com/media/supper.webp" }, { property: "og:image:alt", content: "Supper" }, { name: "twitter:image:alt", content: "Supper" },
    ]);
    expect(coverImage([{ pathname: "/events/plain", loaderData: { event: { title: "Plain", coverSrc: null } } }], "https://example.com")).toBeUndefined();
  });

  it("emits absolute canonical, og:url and og:image for the current path when APP_URL is set", () => {
    rememberSiteUrl("https://example.com/");
    const { meta, links } = head(["/", "/about"]);
    expect(links.find((l) => l.rel === "canonical")?.href).toBe("https://example.com/about");
    expect(metaContent(meta, "og:url")).toBe("https://example.com/about");
    const image = metaContent(meta, "og:image");
    expect(image).toBe("https://example.com/og-image.jpg?v=3");
    expect(metaContent(meta, "og:image:width")).toBe("1200");
    expect(metaContent(meta, "og:image:height")).toBe("630");
    expect(metaContent(meta, "og:image:alt")).toBeTruthy();
    expect(metaContent(meta, "twitter:site")).toBeUndefined();
  });

  it("names the site and its locale on every page", () => {
    rememberSiteUrl("");
    const { meta } = head(["/"]);
    expect(metaContent(meta, "og:site_name")).toBe("The Women’s Collective");
    expect(metaContent(meta, "og:locale")).toBe("en_US");
  });
});
