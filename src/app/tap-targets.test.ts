// The 390px and accessibility pass (SYE-73): what the browser audit found, held in the stylesheets and components.
// Tap targets are 44px on phones (the header's rule, now every control the audit measured smaller), the Lexicon cover's
// outline pills reach only its own buttons (a descendant rule turned the Share and Introduce me dialogs' ink buttons ink
// on ink), and /account's hidden save bar no longer takes the clicks meant for the page under it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(`${process.cwd()}/src/app/${file}`, "utf8");

type Rule = { media: string[]; selectors: string[]; decls: Record<string, string> };
/** Every style rule of a stylesheet, with the @media preludes around it (@layer is transparent). */
function rules(css: string): Rule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const stack: string[] = [];
  let buf = "";
  for (const ch of src) {
    if (ch === "{") { stack.push(buf.trim()); buf = ""; }
    else if (ch === "}") {
      const prelude = stack.pop() ?? "";
      if (!prelude.startsWith("@") && buf.trim()) {
        const decls = Object.fromEntries(buf.split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]));
        out.push({ media: stack.filter((s) => s.startsWith("@media")), selectors: prelude.split(",").map((s) => s.trim()), decls });
      }
      buf = "";
    } else buf += ch;
  }
  return out;
}
const PHONE = "@media (max-width: 640px)";
/** What `selector` resolves to for `prop`: the last rule naming it, on phones (base rules and phone rules) or wide. */
function value(file: string, selector: string, prop: string, phone: boolean): string | undefined {
  let found: string | undefined;
  for (const r of rules(read(file))) {
    if (!r.selectors.includes(selector) || !(prop in r.decls)) continue;
    if (r.media.length === 0 || (phone && r.media.every((m) => m === PHONE))) found = r.decls[prop];
  }
  // The component library's sizes are tokens (src/ui/tokens.css).
  return found?.replace(/var\((--ui-[\w-]+)\)/g, (_, name: string) => new RegExp(`${name}: ([^;]+);`).exec(read("../ui/tokens.css"))![1]!);
}

describe("tap targets on phones (390px)", () => {
  it.each([
    ["twc.css", ".twc-nav .twc-btn", "min-height"], // the header's Join and Account pills (33px before)
    ["twc.css", ".twc-nav a:not(.twc-btn)", "min-width"], // Events, Log in (43px and 37px wide)
    ["../ui/choice.css", ".twc-check", "min-height"], // every tick box with a one-line label: the review's corrections (22px)
    ["twc.css", ".twc-footer__cols a", "min-height"], // the footer's links (20px)
    ["twc.css", ".twc-footer__cols a", "min-width"], // About, FAQ
    ["twc-public.css", ".twc-daylist a", "min-height"], // the events calendar's day list (22px)
    ["../ui/filter.css", ".ui-word", "min-height"], // /membership's Monthly · Yearly (20px), the feed's filters (19px)
    ["../ui/filter.css", ".ui-word", "min-width"], // Ask (23px wide)
    ["../ui/filter.css", ".ui-pill", "min-height"], // the events' filters, booking's times
    ["../ui/filter.css", ".ui-pill--sm", "min-height"], // the admin's filters (36px)
    ["../ui/filter.css", ".ui-pill--xs", "min-height"], // /directory's neighborhoods and /feed's filters (32px, SYE-76)
    ["../ui/filter.css", ".ui-picks--list > .ui-word", "min-height"], // /leadership's Meet the team (39px, TWCN-21 PUB-4)
    ["../ui/disclosure.css", ".ui-details > summary", "min-height"], // the arches' benefit lines, every question
    ["../ui/disclosure.css", ".ui-fold__row", "min-height"], // every fold: Your lexicon's tabs, a form's wording groups
    ["../ui/tabs.css", ".ui-tab", "min-height"], // every row of tabs
    ["../ui/pager.css", ".ui-back", "min-height"], // every way back
    ["../ui/button.css", ".twc-btn--compact", "min-height"], // /account's small pills (36px), the zoomed map's way back (31px before)
    ["../ui/input.css", ".twc-input--sm", "min-height"], // /directory's search and constellation select, a picked photo's description (40px)
    ["twc-app.css", "button.air-link", "min-height"], // "Add another", "Discard changes" (20px)
    ["../ui/input.css", ".twc-input--sm", "min-height"], // Notifications' email choices (21px, TWCN-21 MEM-5), every compact field
    ["twc-app.css", ".air-bell-head button", "min-height"], // the bell's Mark all read (20px)
    ["../ui/file.css", ".ui-file--quiet", "min-height"], // the composer's Photo (19px before)
    ["../ui/act.css", ".ui-act", "min-height"], // a post's Like, Comment and Share
    ["../ui/button.css", ".twc-btn.twc-btn--small", "min-height"], // the composer's Post (33px on a wide page)
    ["twc-app.css", ".air-compose-foot .air-link", "min-width"], // the composer's Photo and its kinds ("Ask" is 24px of words)
    ["twc-app.css", ".air-entry .air-icon-btn--sm", "width"], // a post's and a reply's trash button (36px)
    ["twc-app.css", ".air-entry .air-icon-btn--sm", "height"],
    ["twc-app.css", "label.air-link", "min-height"], // the Directory card's Add business logo (20px)
  ])("%s %s has %s 44px", (file, selector, prop) => {
    expect(value(file, selector, prop, true)).toBe("44px");
  });
  it("the carousels', the months' and a list's arrows are 44px on every width", () => {
    expect(value("../ui/button.css", ".air-icon-btn", "width", false)).toBe("44px");
    expect(value("../ui/button.css", ".air-icon-btn", "height", false)).toBe("44px");
  });
  it("a plain icon button is 44px on a phone with no negative margin, so a row of them (mail's toolbar) never overlaps", () => {
    expect(value("../ui/button.css", ".air-icon-btn--sm", "width", true)).toBe("44px");
    expect(value("../ui/button.css", ".air-icon-btn--sm", "height", true)).toBe("44px");
    // The trash's pull into the post's edge belongs to the feed alone: no rule anywhere gives every plain one a margin.
    for (const file of ["twc-app.css", "../ui/button.css"]) expect(value(file, ".air-icon-btn--sm", "margin", true)).toBeUndefined();
  });
  it("the card dialog's 40px close takes a 44px target (TWCN-21, MEM-5)", () => {
    expect(value("twc-lexicon.css", ".lex-dialog-x", "width", false)).toBe("40px");
    expect(value("twc-lexicon.css", ".lex-dialog-x::after", "inset", false)).toBe("-2px");
  });
  it("booking's month arrows and choices are 44px, and its day cells keep to their columns at 320px", () => {
    const src = readFileSync(`${process.cwd()}/src/features/cal/booking-ui.tsx`, "utf8");
    for (const name of ["Previous month", "Next month"]) expect(src).toMatch(new RegExp(`<ArrowButton dir="(?:prev|next)" label="${name}"`));
    // Its ticks and radios are the library's Checkbox and Choices, whose whole line is 44px tall on a phone.
    expect(src).toMatch(/<Checkbox /);
    expect(src).toMatch(/<Choices[\s\S]*?look="rows"/);
    expect(src).not.toContain("twc-check");
    expect(value("../ui/choice.css", ".twc-check", "min-height", true)).toBe("44px");
    // Square cells 44px tall are 44px wide too unless told otherwise: wider than a 320px phone's seventh, they covered the next day.
    expect(value("twc-public.css", ".twc-daypick button", "width", true)).toBe("100%");
  });
  it("Notifications' email choices and Add business logo are the library's pieces that are 44px on phones", () => {
    const src = (file: string) => readFileSync(`${process.cwd()}/src/${file}`, "utf8");
    expect(src("features/notifications/NotificationPrefs.tsx")).toMatch(/<Select compact aria-labelledby=\{id\}/);
    expect(src("features/account/ProfileCards.tsx")).toMatch(/<FileButton\s+link="tool" [^>]*className="min-w-11 /); // label.air-link, 44px tall
  });
  it("every text field is 16px on phones, so iOS Safari doesn't zoom into it (TWCN-21, MEM-6)", () => {
    expect(value("../ui/input.css", ".twc-input", "font-size", true)).toBe("16px");
    // The directory's search, the composer's field and a photo's description are the library's Input, SearchField and Textarea.
    expect(value("../ui/input.css", ".twc-input", "font-size", true)).toBe("16px");
  });
  it("the card's turn-back circle keeps its 32px look with a 44px target", () => {
    expect(value("twc-lexicon.css", ".lex-turnback", "width", false)).toBe("32px");
    expect(value("twc-lexicon.css", ".lex-turnback::after", "inset", false)).toBe("-6px");
  });
});

describe("/feed on a phone", () => {
  it("a picked photo's 28px remove button takes a 44px target", () => {
    expect(value("../ui/button.css", ".air-icon-btn--corner", "width", true)).toBe("28px");
    expect(value("../ui/button.css", ".air-icon-btn--corner::after", "inset", true)).toBe("-8px");
  });
  it("a post's work, and a reply's place and time, each take their own line, so no separator is left at a line's end", () => {
    for (const s of [".air-entry-work", ".air-reply-meta", ".air-answer-meta"]) expect(value("twc-app.css", s, "display", true)).toBe("block");
    for (const s of [".air-entry-work > .air-sep", ".air-answer-meta > .air-sep"]) {
      expect(value("twc-app.css", s, "display", true)).toBe("none");
      expect(value("twc-app.css", s, "display", false)).toBeUndefined(); // one line on a wide page
    }
  });
  it("the side column's links are 44px wherever it stands under the feed (1100px and below), not only on a phone", () => {
    const narrow = rules(read("twc-app.css")).filter((r) => r.media.join() === "@media (max-width: 1100px)");
    for (const s of [".air-feed-chans a", ".air-feed-go > a"]) expect(narrow.find((r) => r.selectors.includes(s) && "min-height" in r.decls)?.decls["min-height"], s).toBe("44px");
  });
  it("four filter pills sit two and two, so none is alone on a second row; the feed's are words, 44px square", () => {
    expect(value("../ui/filter.css", ".ui-picks--fills:has(> .ui-pill:nth-child(4))", "grid", true)).toBe("auto / 1fr 1fr");
    expect(readFileSync(`${process.cwd()}/src/routes/_authenticated/feed.tsx`, "utf8")).toMatch(/<FilterPills label="Filter the feed" look="words" /);
    expect(value("../ui/filter.css", ".ui-word", "min-height", true)).toBe("44px");
    expect(value("../ui/filter.css", ".ui-word", "min-width", true)).toBe("44px");
  });
});

describe("the member header on phones", () => {
  it("is two rows: the lockup with the bell and her avatar, then the links from gutter to gutter", () => {
    expect(value("twc-app.css", ".air-top", "flex-wrap", true)).toBe("wrap");
    // The screen's width, so a row of links that slides reaches both edges while its first link keeps the gutter.
    expect(value("twc-app.css", ".air-nav", "flex", true)).toBe("1 0 calc(100% + 2 * var(--twc-gut))");
    expect(value("twc-app.css", ".air-nav", "padding-inline", true)).toBe("var(--twc-gut)");
    // The bell and avatar follow the lockup in the page (UX audit NAV-05): on phones they keep the DOM's order, so Tab goes
    // along the two rows; where the header is one row, `order` puts them after the links.
    expect(value("twc-app.css", ".air-acts", "order", true)).toBe("0");
    expect(value("twc-app.css", ".air-acts", "order", false)).toBe("1");
    expect(value("twc-app.css", ".air-nav", "order", true)).toBeUndefined();
  });
  it("keeps its account menu and the bell's panel inside the screen, scrolling past it", () => {
    // Both are the library's PopoverPanel.
    expect(value("../ui/popover.css", ".ui-popover", "max-height", true)).toMatch(/^var\(--available-height,/);
    expect(value("../ui/popover.css", ".ui-popover", "overflow-y", true)).toBe("auto");
    expect(value("twc-app.css", ".air-bell-panel ul", "overflow-y", true)).toBe("auto");
    expect(value("twc-app.css", ".air-bell-panel ul", "min-height", true)).toBe("0");
  });
});

describe("the profile cover's actions", () => {
  it("are 44px, as are the index's links and the other features' compact buttons on the page", () => {
    expect(value("twc-book.css", ".book-acts > .twc-btn--compact", "min-height", false)).toBe("44px");
    expect(read("twc-book.css")).toContain(".book-body :is(.lex-both, .book-asks__act, .book-guest form div) > .twc-btn--compact { min-height: 44px; }");
    expect(value("twc-book.css", ".book-index a", "min-height", false)).toBe("44px");
    expect(value("twc-book.css", ".book-bar > a", "min-height", false)).toBe("44px");
  });

  it("style only the Share and Introduce me buttons themselves, never the buttons in their dialogs", () => {
    const cover = rules(read("twc-book.css")).flatMap((r) => r.selectors).filter((s) => s.includes(".book-acts") && s.includes(".twc-btn"));
    expect(cover.length).toBeGreaterThan(0);
    for (const s of cover) expect(s).toMatch(/^\.book-acts > \.twc-btn--compact/);
    // The rule reaches them only while each opens from the library's compact button (an old class left it unused once).
    for (const file of ["features/coffee/BookCoffeeButton.tsx", "features/introductions/IntroduceButton.tsx", "app/share/ProfileShare.tsx"]) {
      expect(readFileSync(`${process.cwd()}/src/${file}`, "utf8"), file).toMatch(/<Button variant="outline" size="compact" className=\{className\}/);
    }
  });
});

describe("the public pages' phone pass (TWCN-21 PUB-4)", () => {
  const src = (file: string) => readFileSync(`${process.cwd()}/src/${file}`, "utf8");
  it("/faq's Topics links are 44px tall on phones", () => {
    expect(value("twc-public.css", ".twc-toc a", "min-height", true)).toBe("44px");
  });
  it.each([
    ["app/layout/StatusPages.tsx", /className="twc-inlink twc-hit">\{l\.label\}/], // the 404's Events, Join, Log in (20px)
    ["ui/form.tsx", /<a href=\{`#\$\{targetId\}`\} className="twc-hit"/], // the summary's links to each field (16px)
    ["ui/form.tsx", /className="twc-hit text-\[13px\][^"]*"\s*>\s*<Changing value=\{fix\.count\} roll>\{fix\.count\}<\/Changing> to fix/], // 45×19
    ["features/auth/SecondFactor.tsx", /<TextButton [^\n]*>\s*\{backup \? "Use the emailed code" : "Use a backup code instead"\}/], // 169×20 (ADM-11): TextButton's .twc-hit
  ])("%s carries a 44px target", (file, pattern) => {
    expect(src(file)).toMatch(pattern);
  });
  it("the home program's event title stretches its link over the whole card, far past 44px", () => {
    expect(value("twc-home.css", ".twc-evc", "position", true)).toBe("relative");
    expect(value("twc-home.css", ".twc-evc__link::after", "inset", true)).toBe("0");
    expect(value("twc-home.css", ".twc-evc__link::after", "position", true)).toBe("absolute");
  });
  it("/auth's fields take the shared 16px on phones (ADM-12): no sign-in rule sets a smaller size", () => {
    expect(value("../ui/input.css", ".twc-input", "font-size", true)).toBe("16px");
    expect(value("twc-forms.css", ".twc-flogin .twc-input", "font-size", true)).toBeUndefined();
  });
});

describe("the public forms' numbered questions", () => {
  const onQuestion = rules(read("twc-forms.css")).filter((r) => r.selectors.some((s) => /\[data-question\]/.test(s)));
  it("draw their hairline on the label or legend, never on the fieldset, whose edge runs through its legend's text", () => {
    const drawn = onQuestion.filter((r) => ["box-shadow", "border", "border-top", "background"].some((p) => p in r.decls)).map((r) => r.selectors.join(", "));
    expect(drawn).toEqual([".twc-form [data-question] > :is(label, legend)"]);
  });
});

describe("the sign-in pages' text links (SYE-76)", () => {
  it("are 44px tall: Forgot password?, and each line under the button, so neither's reach covers the other when they stack", () => {
    // The library's TextButton carries .twc-hit, the 44px hit area; a TextLink is given it.
    expect(readFileSync(`${process.cwd()}/src/ui/link.tsx`, "utf8")).toMatch(/export function TextButton[^]*textLinkClass\(look, cn\("twc-hit"/);
    const src = readFileSync(`${process.cwd()}/src/routes/auth.tsx`, "utf8");
    expect(src).toMatch(/<TextButton onClick=\{\(\) => switchTo\("forgot"\)\} className=\{forgotLink\}>Forgot password\?<\/TextButton>/);
    expect(src).toMatch(/<p className="twc-flogin__more">[^]*Create an account<\/TextButton><\/span>[^]*>Log in<\/TextButton><\/span>[^]*Back to log in<\/TextButton><\/span>[^]*<TextLink to="\/join" className="twc-hit">Apply to join<\/TextLink><\/span>/);
    expect(value("twc-forms.css", ".twc-flogin__more > span", "min-height", false)).toBe("44px");
  });
});

describe("joining and signing in on a phone", () => {
  const src = (file: string) => readFileSync(`${process.cwd()}/src/${file}`, "utf8");
  it("each other area and the other plan is a 44px target above the form, and /unsubscribe's and step 5's ways on are too", () => {
    expect(src("features/applications/JoinSteps.tsx")).toMatch(/switchLink = "twc-inlink flex w-fit min-h-11 items-center"/);
    expect(src("features/applications/JoinSteps.tsx").match(/<Link [^>]*replace className=\{switchLink\}>/g)).toHaveLength(2);
    expect(src("routes/join_.pay.tsx")).toMatch(/className="twc-inlink twc-hit self-start text-pretty">Do this later/);
    expect(src("routes/unsubscribe.tsx")).toMatch(/className="twc-inlink twc-hit w-fit">Choose what we email you/);
  });
  it("Forgot password? keeps its own line height, so the field sits under its label, with a 44px target (16 + 20 + 8)", () => {
    expect(src("routes/auth.tsx")).toMatch(/forgotLink = "relative min-h-0 text-\[13px\]\/5 [^"]*after:-top-4 after:-bottom-2/);
  });
  it("the application's sticky progress runs edge to edge and stays one line", () => {
    expect(value("../ui/form.css", ".twc-fprogress", "margin-inline", true)).toBe("calc(-1 * var(--twc-gut))");
    expect(value("../ui/form.css", ".twc-fprogress", "padding-inline", true)).toBe("var(--twc-gut)");
    expect(src("ui/form.tsx")).toMatch(/className="flex min-h-6 items-center [^"]*sm:flex-wrap"/);
  });
  it("a field of the application reached with Tab stops below the sticky progress, not under it", () => {
    expect(value("../ui/form.css", ".twc-fprogress ~ * :is(input", "scroll-margin-top", false)).toBe("88px");
  });
});

describe("the event editor's way back (SYE-80)", () => {
  it("\"Back to events\" is a 44px target on the new and the edit page", () => {
    for (const page of ["admin_.events.new.tsx", "admin_.events.$uid.tsx"]) {
      const src = readFileSync(`${process.cwd()}/src/routes/_authenticated/_admin/${page}`, "utf8");
      expect(src).toMatch(/<BackLink to="\/admin\/\$section" params=\{\{ section: "events" \}\}>Back to events</); // .ui-back, above
    }
  });
});

describe("the phone pass over the Lexicon and Tiers screens (SYE-95)", () => {
  const src = (file: string) => readFileSync(`${process.cwd()}/src/${file}`, "utf8");
  it("a standalone text link's hit area grows to 44px above and below its line, on /feed's names too", () => {
    expect(value("twc.css", ".twc-hit", "position", false)).toBe("relative");
    expect(value("twc.css", ".twc-hit::after", "inset", false)).toBe("min(0px, calc(50% - 22px)) 0");
    expect(value("twc-app.css", "a.air-entry-name", "position", false)).toBe("relative");
    expect(value("twc-app.css", "a.air-entry-name::after", "inset", false)).toBe("min(0px, calc(50% - 22px)) 0");
  });
  it.each([
    ["features/cal/events-ui.tsx", /className="twc-link twc-hit min-w-0 break-words"/], // the event's map link (69×20)
    ["routes/index.tsx", /<Link to="\/directory" className="twc-hit">Open the directory/], // the home page's member strip (134×17)
    ["features/account/AccountSettings.tsx", /<TextLink look="tool"[^>]*>Need to change it\? Contact us/], // 185×20; `tool` carries .twc-hit
    ["features/account/ProfileCards.tsx", /<TextLink look="quiet" className="twc-hit"[^>]*>Payments and membership/], // 181×21
    ["features/cal/admin-ui.tsx", /className=\{cn\("twc-hit font-display text-lg[^"]*", ring\)\}>\{e\.title\}<\/Link>/], // the events list's titles (84×24, ADM-11)
  ])("%s carries .twc-hit", (file, pattern) => {
    expect(src(file)).toMatch(pattern);
  });
  it("two stacked .twc-hit links sit 24px apart, so a tap never lands on the other: the venue and the call, the two billing links", () => {
    expect(src("features/cal/events-ui.tsx")).toMatch(/<span className=\{event\.location \? "mt-4" : undefined\}><EventLocation location=\{event\.joinDetails\} join map \/><\/span>/); // flex gap-2 + mt-4
    expect(src("features/account/ProfileCards.tsx")).toMatch(/<dd className="flex flex-wrap gap-x-4 gap-y-6">\s*\{billing\.payLink && <TextAnchor look="quiet" className="twc-hit"/);
  });
  it("the Lexicon editor's Show on my card and its choices are 44px tall on phones, Clear and Add 44px wide", () => {
    const lexicon = src("features/account/LexiconSection.tsx") + src("features/account/PromptField.tsx");
    expect(value("../ui/choice.css", ".air-pick", "min-height", true)).toBe("44px"); // at 640px too, as every phone rule
    expect(lexicon).toMatch(/<Checkbox compact checked=\{picked\}/); // compact is .air-pick
    expect(lexicon).toMatch(/<Radio key=\{c\} compact /);
    expect(lexicon).toMatch(/<TextButton look="tool" className="min-w-11 justify-center[^"]*" onClick=\{\(\) => onChange\(undefined\)\}>Clear</);
    expect(value("../ui/section.css", ".ui-add.twc-hit::after", "inset", false)).toBe("min(0px, calc(50% - 22px))");
  });
});

describe("admin on a phone (SYE-96)", () => {
  const admin = (file: string) => readFileSync(`${process.cwd()}/src/features/admin/${file}`, "utf8");
  it("People Details: Founding member, Ambassador and the awarded badges are 44px-tall labels on phones", () => {
    // The library's compact checkbox is the `.air-pick` label, 44px tall on phones.
    expect(value("../ui/choice.css", ".air-pick", "min-height", true)).toBe("44px");
    const members = admin("MembersPanel.tsx");
    expect(members).toMatch(/<Checkbox compact label="Founding member" checked=\{member\.founding\}/);
    expect(members).toMatch(/<Checkbox compact label="Ambassador" checked=\{member\.ambassador\}/);
    expect(members).toMatch(/<Checkbox key=\{badge\} compact /);
  });
  it("a form card's Duplicate and Delete are 44px on phones, at the card's edge, and the library's 36px plain icon button from sm", () => {
    const src = admin("FormsListPanel.tsx");
    expect(src.match(/<IconButton look="plain" [^>]*className="relative z-10 max-sm:m-0 max-sm:size-11"/g)).toHaveLength(2);
    expect(value("../ui/button.css", ".air-icon-btn--sm", "width", false)).toBe("36px");
    expect(src).toMatch(/<div className="flex min-w-0 flex-wrap items-center gap-1\.5 [^"]*max-sm:gap-0">\s*<FormStatusChip status=\{status\} \/>/); // on phones a row of its own
  });
  it("a form card's title row wraps, so its status and actions drop under a long title in a narrow card instead of overflowing it", () => {
    expect(admin("FormsListPanel.tsx")).toMatch(/<div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">\s*<h3 id=\{headingId\}/);
  });
  it("the form editor's Back to forms and its public links are 44px tall; Answers go to takes .twc-hit", () => {
    const src = admin("FormPage.tsx");
    expect(src).toMatch(/<BackLink to="\/admin\/forms">Back to forms</);
    expect(src).toMatch(/<TextAnchor href=\{href\} newTab className="inline-flex min-h-11 items-center gap-1\.5">/);
    expect(src).toMatch(/<TextAnchor className="twc-hit [^"]*" href=\{info\.answers\[1\]\}/);
  });
  it("an area's page tabs (Inbox · Mail, Forms · Questions…) are 44px tall and at least 44px wide (Mail was 31px, TWCN-21)", () => {
    expect(value("../ui/tabs.css", ".ui-tab", "min-height", false)).toBe("44px");
    expect(value("../ui/tabs.css", ".ui-tabs--line > .ui-tab", "min-width", false)).toBe("44px");
  });
  it("a question's Required switch and Answer type picker are 44px tall", () => {
    const editor = readFileSync(`${process.cwd()}/src/features/forms/FormEditor.tsx`, "utf8");
    expect(editor).toMatch(/<Toggle compact label="Required" /);
    expect(value("../ui/toggle.css", ".ui-toggle--sm", "min-height", true)).toBe("44px");
    expect(editor).toMatch(/<Select compact id=\{id\(`\$\{q\.uid\}-type`\)\}/);
    expect(value("../ui/input.css", ".twc-input--sm", "min-height", true)).toBe("44px");
  });
  it("the question editor's move, delete and remove-choice buttons are 44px and its notes and choices 16px on phones", () => {
    const editor = readFileSync(`${process.cwd()}/src/features/forms/FormEditor.tsx`, "utf8");
    expect(editor).toMatch(/const iconButton = "max-sm:m-0 max-sm:size-11";/);
    expect(editor.match(/<IconButton look="plain" /g)).toHaveLength(4);
    expect(editor.match(/className=\{(?:iconButton|cn\(iconButton, "size-8"\))\}/g)).toHaveLength(4);
    expect(editor).toMatch(/aria-label="Help text \(optional\)"[\s\S]{0,300}max-sm:min-h-11 [^"]*max-sm:text-base/);
    expect(editor).toMatch(/cn\(pill, "max-w-full [^"]*max-sm:text-base/);
  });
  it("below lg a form editor's save bar rests at the form's end, and floats at the window's foot only while it has something to say", () => {
    const bar = rules(read("../ui/save-bar.css")).filter((r) => r.media.includes("@media (width < 64rem)"));
    const of = (selector: string) => bar.find((r) => r.selectors.includes(selector))?.decls;
    expect(of(".air-formbar:not([data-floats])")?.position).toBe("static");
    expect(of(".air-formbar[data-floats]")?.bottom).toBe("12px"); // Eve is in the menu bar there
  });
  it("a custom form's Change in Settings is 44px tall", () => {
    expect(admin("FormPage.tsx")).toMatch(/<TextButton className="inline-flex min-h-11 items-center" onClick=\{\(\) => select\("settings"\)\}>Change in Settings</);
  });
});

describe("Eve on a phone (TWCN-21)", () => {
  const EVE = "../features/eve/eve.css";
  it("every button in her panel is 44px (Close, Cancel, Confirm, Undo, Send), and her message field is 16px so iOS doesn't zoom", () => {
    expect(value(EVE, '.eve-root [data-slot="button"]', "min-height", true)).toBe("2.75rem");
    expect(value(EVE, '.eve-root [data-slot="button"]', "min-width", true)).toBe("2.75rem");
    expect(value(EVE, '.eve-root [data-slot="button"]', "min-height", false)).toBeUndefined();
    expect(value(EVE, '.eve-root [data-slot="textarea"]', "font-size", true)).toBe("1rem");
  });
  it("her button is in the menu bar, 44px both ways, and the floating one is gone below lg, so it never covers a control", () => {
    const dock = readFileSync(`${process.cwd()}/src/features/eve/eve-dock.css`, "utf8");
    expect(dock).toMatch(/\.eve-bar-btn \{[^}]*min-width: 2\.75rem; min-height: 2\.75rem;/);
    expect(dock).toMatch(/@media not all and \(min-width: 64rem\) \{ \.eve-trigger \{ display: none; \} \}/);
  });
});
