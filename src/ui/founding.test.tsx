// @vitest-environment jsdom
// The founding sign (First light) before a name: only for a founding member, on the first word's line, never read out,
// and "Founding member" said once beside the heading, not in it.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FoundingName, FoundingSaid, FoundingSign } from "@/ui";

afterEach(cleanup);

describe("FoundingName", () => {
  it("is the name as it is for anyone else, with the break she asks for between the first word and the rest", () => {
    const { container } = render(<h2><FoundingName name="Ada Lovelace" /></h2>);
    expect(container.querySelector("h2")!.innerHTML).toBe("Ada Lovelace");
    cleanup();
    expect(render(<h2><FoundingName name="Ada Lovelace" founding={false} split={<br />} /></h2>).container.querySelector("h2")!.innerHTML).toBe("Ada<br>Lovelace");
  });

  it("puts the sign and the first word in one unbreakable span, the rest of the name after it", () => {
    render(<h2><FoundingName name="Ada Byron Lovelace" founding /></h2>);
    const h = screen.getByRole("heading", { name: "Ada Byron Lovelace" }); // the sign is no part of her name
    expect(h.textContent).toBe("Ada Byron Lovelace");
    const lead = h.firstElementChild!;
    expect(lead.className).toBe("ui-fname");
    expect(lead.textContent).toBe("Ada");
    expect(lead.firstElementChild!.className).toContain("ui-fsign");
    expect(h.querySelectorAll(".ui-fsign")).toHaveLength(1);
  });

  it("keeps the break between the first word and the rest, and a one-word name works", () => {
    render(<><h2><FoundingName name="Ada Lovelace" founding split={<br />} /></h2><h3><FoundingName name="Cher" founding /></h3></>);
    expect(screen.getByRole("heading", { level: 2 }).querySelector(".ui-fname + br")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Cher");
  });
});

describe("a long first word", () => {
  it("may break, a shorter one never parts from its sign", () => {
    const lead = (name: string) => render(<h2><FoundingName name={name} founding /></h2>).container.querySelector(".ui-fname")!.className;
    expect(lead("Wolfeschlegelsteinhausen Lovelace")).toContain("ui-fname--long");
    expect(lead("Bartholomewina")).toContain("ui-fname--long");
    expect(lead("Alexandrina Lovelace")).toBe("ui-fname");
    expect(readFileSync(`${process.cwd()}/src/ui/founding.css`, "utf8")).toMatch(/\.ui-fname--long \{ white-space: normal; overflow-wrap: anywhere; \}/);
  });
});

describe("FoundingSign and FoundingSaid", () => {
  it("the sign is drawn, never read out, and carries no text of its own", () => {
    const { container } = render(<FoundingSign />);
    const sign = container.firstElementChild!;
    expect(sign.getAttribute("aria-hidden")).toBe("true");
    expect(sign.textContent).toBe("");
    expect(sign.querySelector("svg")!.getAttribute("focusable")).toBe("false");
    expect(sign.querySelectorAll("circle")).toHaveLength(16); // the ring of dots, and the star's one path
    expect(sign.querySelectorAll("path")).toHaveLength(1);
  });

  it("is said once, in words only a screen reader gets", () => {
    const { container } = render(<><h2><FoundingName name="Ada Lovelace" founding /></h2><FoundingSaid /></>);
    expect(container.querySelectorAll(".sr-only")).toHaveLength(1);
    expect(container.querySelector(".sr-only")!.textContent).toBe("Founding member");
    expect(container.querySelector("h2")!.textContent).not.toMatch(/Founding/);
  });

  it("is cobalt, the link blue, and sized with the type, 16px at the least and 28px at the most", () => {
    const css = readFileSync(`${process.cwd()}/src/ui/founding.css`, "utf8");
    expect(css).toMatch(/\.ui-fsign \{[^}]*width: clamp\(16px, 0\.9em, 28px\); height: clamp\(16px, 0\.9em, 28px\);[^}]*color: var\(--color-sb-blue-ink\);/);
    expect(css).toMatch(/\.ui-fname \{ white-space: nowrap; \}/);
  });
});
