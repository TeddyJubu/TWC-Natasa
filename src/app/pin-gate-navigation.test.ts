// @vitest-environment jsdom
// The open home's guard (pinGateNavigation in site-preview.ts, PIN_COMING_SOON=home): a visitor without the PIN reaches a page behind it
// only with a full page load, which the server's gate answers; the open pages are navigated as usual.
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { pinGateNavigation, pinlessOn, rememberPinless } from "./site-preview";

const go = (href: string, preload = false) => () => pinGateNavigation({ location: { pathname: new URL(href, "https://club.test").pathname, href }, preload });
const thrown = (run: () => void) => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

afterEach(() => rememberPinless(undefined));

describe("pinGateNavigation", () => {
  it("does nothing for a PIN holder or anyone the server didn't mark", () => {
    expect(pinlessOn()).toBe(false);
    expect(thrown(go("/about"))).toBeUndefined();
    rememberPinless(false);
    expect(thrown(go("/admin"))).toBeUndefined();
  });

  it("sends a visitor without the PIN to a page behind it with a full page load, path and query kept", () => {
    rememberPinless(true);
    for (const href of ["/about", "/events?tab=past", "/admin", "/directory", "/members/ana"]) {
      const error = thrown(go(href)) as { options?: { href?: string; reloadDocument?: boolean } };
      expect(isRedirect(error), href).toBe(true);
      expect(error.options).toMatchObject({ href, reloadDocument: true });
    }
  });

  it("loads a link to a card on such a page (/calendar#plans) without its #: with it the browser only jumps within the page, and the guard would run without end", () => {
    rememberPinless(true);
    for (const [href, loads] of [["/calendar#plans", "/calendar"], ["/events?tab=past#list", "/events?tab=past"]]) {
      expect((thrown(go(href!)) as { options?: object }).options).toMatchObject({ href: loads, reloadDocument: true });
    }
  });

  it("stops a hover's preload of such a page before its loader asks the server anything, without a word", () => {
    rememberPinless(true);
    expect(isNotFound(thrown(go("/about", true)))).toBe(true);
  });

  it("lets her move between the open home's pages and the pages the PIN leaves open", () => {
    rememberPinless(true);
    for (const href of ["/", "/constellations", "/join?area=queens", "/auth", "/contact", "/f/some-form", "/account#headshot", "/account/billing"]) expect(thrown(go(href)), href).toBeUndefined();
  });
});
