// An article renders as elements only: markup she types is shown as text, and only https links become links.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArticleBody } from "./ArticleBody";

describe("ArticleBody", () => {
  it("shows a script tag and inline HTML as text, and links only https with nofollow", () => {
    const html = renderToStaticMarkup(<ArticleBody body={'<script>alert(1)</script>\n\n<img src=x onerror=alert(1)> [x](javascript:alert(1)) https://example.com'} />);
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain('href="javascript');
    expect(html).toContain("[x](javascript:alert(1))");
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="nofollow ugc noopener noreferrer"');
  });
});
