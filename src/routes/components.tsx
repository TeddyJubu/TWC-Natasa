import * as React from "react";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import * as K from "@/index";
import { demoMembers } from "@/showcase/demo-members";
import { Shell, Specimen } from "@/showcase/Shell";
import { GROUPS, library } from "@/showcase/library";
import type { Entry } from "@/showcase/library-kit";
import { previewHead, previewOnly } from "@/showcase/preview-only";
import hero from "@/assets/photography/hero.jpg";
import p1 from "@/assets/photography/portrait-1.jpg";
import p2 from "@/assets/photography/portrait-2.jpg";
import p3 from "@/assets/photography/portrait-3.jpg";
import event from "@/assets/photography/event.jpg";
import flower from "@/assets/illustrations/flower.png";
import { ApplicationForm } from "@/features/applications/ApplicationForm";
import { AREAS } from "@/features/applications/schema";
import { BadgeStickers } from "@/features/badges/BadgeStickers";
import { ProfileShare } from "@/app/share/ProfileShare";
import { CardDeck, EmptySeatCard, LexiconCard } from "@/features/directory/LexiconCard";
import { LexiconProfile } from "@/features/directory/LexiconProfile";
import { lexAmbassador, lexBusiness, lexEmptyProfile, lexMember, lexMonth, lexNoPhoto, lexOwnProfile, lexProfile, lexUptown, lexVisitor } from "@/showcase/lexicon-fixtures";
import type { PromptId } from "@/features/directory/lexicon-shape";
import { YoureIn } from "@/features/account/YoureIn";
import { ArticlesTab } from "@/features/articles/ArticlesTab";
import { EventAccessFacts } from "@/features/cal/events-ui";
import { GuestbookTab } from "@/features/guestbook/GuestbookTab";
import { IntroduceButton } from "@/features/introductions/IntroduceButton";
import { MarketTab } from "@/features/market/MarketTab";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { Seeded } from "@/showcase/Seeded";
import { Button, DisclosureMark } from "@/ui";
import { accessKinds, featureSeeds, welcomeProfile } from "@/showcase/feature-fixtures";

export const Route = createFileRoute("/components")({
  beforeLoad: () => previewOnly(),
  head: () =>
    previewHead([
      { title: "Components — The Women’s Collective Design System" },
      { name: "robots", content: "noindex" },
      { name: "description", content: "Every Women’s Collective component with its variants and states." },
      { property: "og:title", content: "Components — The Women’s Collective Design System" },
      { property: "og:description", content: "Hero, badges, tabs, ribbons, timelines, forms and more." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ]),
  component: Components,
});

const sections: { name: string; render: () => React.ReactNode }[] = [
  { name: "Button", render: () => (<>
    <Specimen label='variant="primary|white|ink|sun|outline|link"'>
      {(["primary", "white", "ink", "sun", "outline", "link"] as const).map((v) => <K.Button key={v} variant={v} className={v === "white" ? "border border-line" : ""}>Join now</K.Button>)}
    </Specimen>
    <Specimen label='size="sm|md|lg" · disabled · state="loading"'>
      <K.Button size="sm">Small</K.Button><K.Button>Medium</K.Button><K.Button size="lg">Large</K.Button><K.Button disabled>Disabled</K.Button><K.Button state="loading">Sending</K.Button>
    </Specimen></>) },
  { name: "Badge", render: () => <Specimen label='variant="soft|glass|solid"'><K.Badge>Our Story</K.Badge><div className="rounded-card bg-sky p-4"><K.Badge variant="glass">Over photos</K.Badge></div><div className="tone-night rounded-card p-4"><K.Badge variant="solid">On night</K.Badge></div></Specimen> },
  { name: "Brand", render: () => <><Specimen label="BrandLockup · compact"><K.BrandLockup /><K.BrandLockup compact /></Specimen><Specimen label="ConstellationLogo · color variants"><div className="grid w-full grid-cols-3 gap-6 sm:grid-cols-5">{(["ink", "long-island-city", "sunnyside", "astoria", "jackson-heights", "elmhurst", "forest-hills", "rego-park"] as const).map((variant) => <K.ConstellationLogo key={variant} variant={variant} size="lg" />)}</div></Specimen></> },
  { name: "Typography", render: () => <Specimen label="Heading · Statement · Stat · Wordmark"><div className="flex w-full flex-col gap-6"><K.Wordmark>TWC</K.Wordmark><K.Heading size="title">Find Your People</K.Heading><K.Statement lead={1} text="Every connection makes the whole community stronger." /><K.Stat value="07" label="Neighborhood colors" /></div></Specimen> },
  { name: "Hero", render: () => <Specimen label="image · badge · title · info · highlight · nav"><K.Hero className="min-h-0 w-full rounded-card pb-12" image={hero} badge="Community" title="Bold Ideas" description="Short intro line." info={{ image: event, text: "Rooftop Hall" }} highlight={{ value: "24", label: "April" }} /></Specimen> },
  { name: "Navbar", render: () => (<>
    <Specimen label='variant="solid"'><K.Navbar className="static" hideOnScroll={false} brand={<K.BrandLockup compact />} links={[{ label: "Mission", href: "#" }, { label: "Constellation", href: "#" }]} action={<K.Button size="sm">Join</K.Button>} /></Specimen>
    <Specimen label='variant="overlay" (on photos)'><div className="relative h-28 w-full overflow-hidden rounded-card bg-sky"><K.Navbar variant="overlay" brand={<K.BrandLockup logoVariant="white" compact />} links={[{ label: "Mission", href: "#" }]} action={<K.Button size="sm" variant="white">Join</K.Button>} /></div></Specimen></>) },
  { name: "Section", render: () => <Specimen label='tone="light|night|dome"'><div className="grid w-full gap-3 md:grid-cols-3">{(["light", "night", "dome"] as const).map((t) => <K.Section key={t} tone={t} className="rounded-b-card border border-line py-10 md:py-12"><p className="text-center font-display text-2xl">{t}</p></K.Section>)}</div></Specimen> },
  { name: "SectionHeader", render: () => <Specimen label="badge · title · intro"><K.SectionHeader badge="Agenda" title="Shape of the Day" intro="Short intro under the headline." /></Specimen> },
  { name: "CurvedGallery", render: () => <Specimen label="images"><K.CurvedGallery className="w-full" images={[{ src: p1, alt: "" }, { src: p2, alt: "" }, { src: p3, alt: "" }]} /></Specimen> },
  { name: "Ribbon", render: () => <Specimen label="text"><K.Ribbon className="w-full" text="Mentorship" /></Specimen> },
  { name: "Tabs", render: () => <Specimen label="items"><K.Tabs className="w-full" items={[{ label: "Mentorship", content: <K.Text>Panel one.</K.Text> }, { label: "Masterclasses", content: <K.Text>Panel two.</K.Text> }, { label: "Events", content: <K.Text>Panel three.</K.Text> }]} /></Specimen> },
  { name: "FeatureCard", render: () => <Specimen label='variant="soft|photo"'><div className="grid w-full gap-3 md:grid-cols-3"><K.FeatureCard tag="Level 12" title="Summit" /><K.FeatureCard variant="photo" image={event} title="Talks & Dinner" description="Over a photo." /><K.FeatureCard tag="7:00 PM" title="Mixer" /></div></Specimen> },
  { name: "MemberCard", render: () => <><Specimen label='variant="grid"'><div className="grid w-full gap-4 md:grid-cols-3">{demoMembers.slice(0, 3).map((member) => <K.MemberCard key={member.id} member={member} />)}</div></Specimen><Specimen label='variant="featured"'><K.MemberCard className="w-full" member={demoMembers[3]} variant="featured" /></Specimen></> },
  { name: "LexiconCard", render: () => <SpecimenLexiconCards /> },
  { name: "LexiconProfile", render: () => <SpecimenLexiconProfile /> },
  { name: "BigCountdown", render: () => <Specimen label="target · ornament · unit"><K.BigCountdown className="w-full text-8xl" target="2027-04-24" ornament={flower} /></Specimen> },
  { name: "Timeline", render: () => <Specimen label="items"><K.Timeline className="w-full" items={[{ time: "09:00 AM", title: "Arrival", description: "Coffee.", image: event }, { time: "10:30 AM", title: "Keynote", image: p2 }]} /></Specimen> },
  { name: "ImageFrame", render: () => <Specimen label='shape="card|panel|thumb"'><div className="grid w-full grid-cols-3 gap-4"><K.ImageFrame src={p1} alt="" /><K.ImageFrame src={p2} alt="" shape="panel" /><K.ImageFrame src={p3} alt="" shape="thumb" ratio="square" /></div></Specimen> },
  { name: "Accordion", render: () => <Specimen label="items"><K.Accordion className="w-full" items={[{ question: "Who can apply?", answer: "Women across Western Queens who feel aligned with the community." }, { question: "Where is it based?", answer: "Across Western Queens neighborhoods." }]} /></Specimen> },
  { name: "Input", render: () => <Specimen label='variant="editorial|boxed" · default · filled · focused · error · disabled'>
    <div className="grid w-full gap-8 md:grid-cols-2 lg:grid-cols-3">
      <K.FormField index="01" label="Full name" htmlFor="input-default" hint="Use the name you introduce yourself with."><K.Input placeholder="Your name" /></K.FormField>
      <K.FormField index="02" label="Studio" htmlFor="input-filled"><K.Input defaultValue="Common Thread Studio" /></K.FormField>
      <K.FormField index="03" label="Email" htmlFor="input-error" error="Enter a complete email address."><K.Input defaultValue="maya@studio" /></K.FormField>
      <K.FormField label="Location" htmlFor="input-boxed"><K.Input variant="boxed" placeholder="City, country" /></K.FormField>
      <K.FormField label="Member code" htmlFor="input-disabled"><K.Input variant="boxed" disabled value="Assigned after review" readOnly /></K.FormField>
      <K.FormField label="Focus preview" htmlFor="input-focus"><K.Input variant="boxed" className="border-sky ring-2 ring-ring/20" value="Active field" readOnly /></K.FormField>
    </div>
  </Specimen> },
  { name: "Textarea", render: () => <Specimen label='variant="editorial|boxed" · resize enabled'>
    <div className="grid w-full gap-8 md:grid-cols-2"><K.FormField index="04" label="The work" htmlFor="textarea-a" hint="A few sentences are enough."><K.Textarea placeholder="Tell us what you are building and why it matters…" /></K.FormField><K.FormField label="A recent win" htmlFor="textarea-b"><K.Textarea variant="boxed" defaultValue="We brought our first collection into three independent stores." /></K.FormField></div>
  </Specimen> },
  { name: "Select", render: () => <Specimen label='variant="editorial|boxed"'>
    <div className="grid w-full gap-8 md:grid-cols-2"><K.FormField index="05" label="Business stage" htmlFor="select-a"><K.Select defaultValue="growing"><option value="starting">Starting out</option><option value="growing">Growing steadily</option><option value="scaling">Scaling a team</option></K.Select></K.FormField><K.FormField label="Time zone" htmlFor="select-b"><K.Select variant="boxed"><option>Europe / London</option><option>America / New York</option><option>Asia / Singapore</option></K.Select></K.FormField></div>
  </Specimen> },
  { name: "Checkbox", render: () => <Specimen label="label · description · checked · disabled">
    <div className="grid w-full gap-6 md:grid-cols-3"><K.Checkbox label="Monthly field notes" description="A considered edit of events and member stories." defaultChecked /><K.Checkbox label="Partner introductions" description="Occasional introductions when there is a clear fit." /><K.Checkbox label="Applications closed" disabled /></div>
  </Specimen> },
  { name: "RadioGroup", render: () => <Specimen label='variant="pills|list"'>
    <div className="grid w-full gap-10 md:grid-cols-2"><K.RadioGroup name="membership-format" legend="Preferred event" defaultValue="studio" options={[{ value: "studio", label: "Studio table" }, { value: "salon", label: "Evening salon" }, { value: "online", label: "Online circle" }]} /><K.RadioGroup variant="list" name="membership-pace" legend="Your current pace" defaultValue="building" options={[{ value: "forming", label: "Forming the idea" }, { value: "building", label: "Building momentum" }, { value: "expanding", label: "Expanding the team" }]} /></div>
  </Specimen> },
  { name: "Switch", render: () => <Specimen label="label · description · checked · disabled">
    <div className="grid w-full gap-6 md:grid-cols-2"><K.Switch label="Open to introductions" description="Let the membership team suggest thoughtful connections." defaultChecked /><K.Switch label="Pause event reminders" description="This setting is managed by your studio lead." disabled /></div>
  </Specimen> },
  { name: "FileUpload", render: () => <Specimen label="accept · multiple · disabled">
    <div className="grid w-full gap-6 md:grid-cols-2"><K.FileUpload label="Add a portrait or studio image" hint="JPG or PNG · up to 8 MB" accept="image/png,image/jpeg" /><K.FileUpload label="Supporting work" hint="PDF · up to 12 MB" accept="application/pdf" /></div>
  </Specimen> },
  { name: "ChoiceGroup", render: () => <Specimen label="legend · options · columns · required"><K.ChoiceGroup className="w-full" name="showcase-opportunities" legend="What would make membership valuable?" hint="Select all that apply." options={[{ value: "peers", label: "Trusted peers" }, { value: "mentors", label: "Mentorship" }, { value: "events", label: "Small events" }, { value: "visibility", label: "Thoughtful visibility" }]} required /></Specimen> },
  { name: "FormNotice", render: () => <Specimen label='tone="soft|accent"'><div className="grid w-full gap-4 md:grid-cols-2"><K.FormNotice title="Privacy note">Private details stay private and are reviewed by a person.</K.FormNotice><K.FormNotice title="Good to know" tone="accent">You can change these permissions whenever you need.</K.FormNotice></div></Specimen> },
  { name: "FormProgress", render: () => <Specimen label="items · current"><K.FormProgress className="w-full" current={3} items={["About", "Work", "Community", "Features", "Directory", "Media", "Events", "Contact", "Guidelines", "Signature"]} /></Specimen> },
  { name: "Reveal", render: () => <Specimen label="once · blur"><div className="grid w-full gap-4 md:grid-cols-2"><K.Reveal className="rounded-card bg-mint p-8"><K.Heading size="title">Soft entrance</K.Heading></K.Reveal><K.Reveal blur className="rounded-card bg-lilac p-8"><K.Heading size="title">Blur entrance</K.Heading></K.Reveal></div></Specimen> },
  { name: "Stagger", render: () => <Specimen label="children reveal in sequence"><K.Stagger className="grid w-full gap-3 sm:grid-cols-3">{["Meet", "Learn", "Grow"].map((label) => <div key={label} className="rounded-card bg-surface p-6 font-display text-2xl">{label}</div>)}</K.Stagger></Specimen> },
  { name: "Application form", render: () => <Specimen label="Complete membership application · conditional questions · submitting switched off" className="[&>div:first-child]:p-0"><SpecimenApplication /></Specimen> },
  { name: "Profile share", render: () => <Specimen label="ProfileShare · link, QR code (SVG/PNG), members-only note · a demo member"><ProfileShare name="Rosa Diaz" catalogueNumber={12} slug="rosa-diaz-12" /><ProfileShare name="Ana Novak" slug="ana-novak-3" /></Specimen> },
  { name: "Badge stickers", render: () => <Specimen label='BadgeStickers · on a card corner: all three (default max={3}) · max={1} · and as an inline list'>
    <div className="relative h-44 w-40 bg-white shadow-[0_1px_3px_rgb(21_20_20/0.18)]"><BadgeStickers badges={["founding", "ambassador", "star_of_the_month"]} className="absolute top-2.5 -right-2" /></div>
    <div className="relative h-44 w-40 bg-white shadow-[0_1px_3px_rgb(21_20_20/0.18)]"><BadgeStickers badges={["ambassador", "star_of_the_month"]} max={1} className="absolute top-2.5 -right-2" /></div>
    <BadgeStickers badges={["founding", "ambassador", "star_of_the_month"]} className="items-start" />
  </Specimen> },
  { name: "Introduce me", render: () => <Member label="IntroduceButton · opens the dialog with the members she may be introduced to"><IntroduceButton member={{ name: "Ines Moreau", catalogueNumber: 31 }} /></Member> },
  { name: "Guestbook tab", render: () => <>{([["reader", "a member who may write"], ["pending", "her own note, waiting for Ines"], ["admin", "an admin, who may remove a note"], ["empty", "no notes yet"]] as const).map(([k, label]) => (
    <Member key={k} label={`GuestbookTab · ${label}`}><GuestbookTab slug={`${SLUG}-${k}`} name="Ines" /></Member>))}</> },
  { name: "My market tab", render: () => <>{([["full", "one listing of each kind, and an ended offer"], ["admin", "as an admin sees it, with Take down"], ["empty", "her own, with nothing listed"]] as const).map(([k, label]) => (
    <Member key={k} label={`MarketTab · ${label}`}><MarketTab slug={`${SLUG}-${k}`} /></Member>))}</> },
  { name: "Articles tab", render: () => <>
    <Member label="ArticlesTab · published articles"><ArticlesTab slug={`${SLUG}-full`} name="Ines" /></Member>
    <Member label="ArticlesTab · none yet, to another member"><ArticlesTab slug={`${SLUG}-empty`} name="Ines" /></Member>
    <Member label="ArticlesTab · none yet, on her own page (own)"><ArticlesTab slug={`${SLUG}-empty`} name="Ines" own /></Member>
  </> },
  { name: "Welcome prompts", render: () => <Member label="YoureIn · the cover, then the four ★ prompts one at a time (saving is off here)"><YoureIn userId="showcase" profile={welcomeProfile} /></Member> },
  { name: "Who it’s for", render: () => <>{accessKinds.map(({ label, access, visitor }) => (
    <Specimen key={label} label={`EventAccessFacts · ${label}`}><div className="w-full max-w-md bg-sb-cream p-5"><EventAccessFacts event={{ access, title: "Supper club", location: "Astoria", mode: null }} visitor={visitor} /></div></Specimen>))}</> },
  { name: "Footer", render: () => <Specimen label="brand · statement · contacts · links"><K.Footer className="w-full rounded-card" brand={<K.BrandLockup logoVariant="white" />} statement="Help someone else shine." links={[{ label: "Our mission", href: "#" }]} note="The Women’s Collective" /></Specimen> },
];

const SLUG = "ines-moreau-31";
/** A member feature on its own ground (the signed-in shells' `air` styles), reading seeded demo data and sending nothing:
 *  its forms and buttons work, and every change stops at `Seeded`. Its confirm steps open in the page's `ConfirmHost`. */
function Member({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Specimen label={label} className="w-full">
      <Seeded data={featureSeeds(SLUG)}>
        <div className="app-ground air w-full p-5 text-ink sm:p-8">{children}</div>
      </Seeded>
    </Specimen>
  );
}

/** The Lexicon card in every version (app code; fixtures in src/showcase/lexicon-fixtures.ts). Hover, tap or Enter turns one over. */
function SpecimenLexiconCards() {
  return (
    <>
      <Specimen label="Member · Business · Ambassador (lead) · Founding · no portrait · nonprofit" className="w-full">
        <div className="w-full bg-sb-ground p-6 sm:p-10">
          <CardDeck label="Lexicon cards">
            <LexiconCard card={lexMember} />
            <LexiconCard card={lexBusiness} />
            <LexiconCard card={lexAmbassador} lead />
            <LexiconCard card={lexNoPhoto} />
            <LexiconCard card={lexUptown} />
          </CardDeck>
        </div>
      </Specimen>
      <Specimen label='Empty seat · version="visitor" (built, not shown to visitors until the owner says so)' className="w-full">
        <div className="w-full bg-sb-ground p-6 sm:p-10">
          <CardDeck label="Other card versions">
            <EmptySeatCard con="uptown" />
            <LexiconCard card={lexVisitor} version="visitor" />
          </CardDeck>
        </div>
      </Specimen>
    </>
  );
}

// Me too on the specimen: as many fictional members as that favorite's count, so no popover claims more than it says.
const meTooPool = [lexMember, lexAmbassador, lexNoPhoto, lexUptown];
const meTooOf = (prompt: PromptId) => {
  const count = lexProfile.tabs.flatMap((t) => t.answers).find((a) => a.prompt === prompt)?.meToo?.count ?? 0;
  return Promise.resolve(meTooPool.slice(0, count));
};

/** The profile page's body: another member's full page, her own half-filled page, and an empty one. */
function SpecimenLexiconProfile() {
  return (
    <>
      {([["another member, full", lexProfile], ["her own page, half filled", lexOwnProfile], ["another member, empty", lexEmptyProfile]] as const).map(([label, profile]) => (
        <Specimen key={label} label={label} className="w-full">
          <div className="w-full bg-sb-ground px-4 py-10 sm:px-10">
            <LexiconProfile profile={profile} month={{ status: "ok", events: profile === lexProfile ? lexMonth : [] }} loadMeToo={meTooOf} />
          </div>
        </Specimen>
      ))}
    </>
  );
}

/** The real application form as a specimen: every question and follow-up works, but submitting is switched off, so
 *  it never says it sent what it didn't (audit A-54). The capture handler stops the submit before the form sees it. */
function SpecimenApplication() {
  return (
    <section aria-label="Application form specimen" className="flex w-full flex-col gap-4" onSubmitCapture={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <K.FormNotice title="Specimen">Submitting is switched off here: this copy of the form sends nothing.</K.FormNotice>
      <ApplicationForm area={AREAS[0]!} submit={() => Promise.reject(new Error("The specimen sends nothing."))} resettable />
    </section>
  );
}

/** One component of the library: what it is for, the file to change, and every state. */
function LibraryEntry({ entry }: { entry: Entry }) {
  return (
    <section id={entry.id} data-specimen={entry.id} className="flex min-w-0 scroll-mt-8 flex-col gap-6">
      <header className="flex flex-col gap-1.5">
        <h2 className="font-display text-3xl">{entry.name}</h2>
        <p className="max-w-prose text-ink-muted">{entry.use}</p>
        <code className="text-xs text-ink-muted">{entry.source}</code>
      </header>
      {entry.render()}
    </section>
  );
}

const navLink = "rounded-xl px-3 py-1.5 text-sm text-ink-muted transition-[transform,background-color,color] duration-300 ease-[var(--ease-snap)] hover:translate-x-1 hover:bg-surface hover:text-ink motion-reduce:transform-none";

/** `?c=<id>` is one component alone; without it, the whole library, then the older design-system parts under it. */
function Components() {
  const [q, setQ] = React.useState("");
  const [listed, setListed] = React.useState(false); // phones: the list folds away under the search
  const listId = React.useId();
  const { href } = useLocation();
  const alone = new URLSearchParams(href.split("#")[0]!.split("?")[1]).get("c");
  const found = (name: string) => name.toLowerCase().includes(q.toLowerCase());
  const shown = alone ? library.filter((e) => e.id === alone) : library.filter((e) => found(e.name));
  const older = alone ? [] : sections.filter((s) => found(s.name));
  return (
    <Shell>
      <ConfirmHost />
      <div className="grid gap-10 md:grid-cols-[13rem_minmax(0,1fr)]">
        {/* Phones: the search and a Components button stay at the top of the screen, and the list opens under them as a
            panel that scrolls by itself, so a chosen component is on the first screen rather than under ninety links. */}
        <aside className="max-md:sticky max-md:top-0 max-md:z-40 max-md:-mx-6 max-md:border-b max-md:border-line max-md:bg-canvas max-md:px-6 max-md:py-3 md:sticky md:top-8 md:max-h-[calc(100dvh-4rem)] md:self-start md:overflow-y-auto">
          <div className="flex items-center gap-2">
            <K.Input aria-label="Search components" placeholder="Search…" value={q} className="h-11 min-w-0 flex-1"
              onChange={(e) => { setQ(e.target.value); if (e.target.value) setListed(true); }} />
            {/* One state opens the list: typing opens it, and the button closes it again with the search still filtering. */}
            <Button variant="outline" size="compact" className="shrink-0 md:hidden" aria-expanded={listed} aria-controls={listId} onClick={() => setListed((on) => !on)}>
              Components <DisclosureMark />
            </Button>
          </div>
          <nav id={listId} aria-label="Components" className={K.cn("mt-4 flex flex-col max-md:max-h-[60dvh] max-md:overflow-y-auto max-md:overscroll-contain", !listed && "max-md:hidden")}>
            {GROUPS.map((group) => {
              const entries = library.filter((e) => e.group === group && found(e.name));
              return entries.length > 0 && (
                <React.Fragment key={group}>
                  <p className="mt-4 px-3 pb-1 text-xs text-ink-muted">{group}</p>
                  {entries.map((e) => <a key={e.id} href={`?c=${e.id}`} aria-current={e.id === alone || undefined} className={K.cn(navLink, "aria-[current]:bg-surface aria-[current]:text-ink")}>{e.name}</a>)}
                </React.Fragment>
              );
            })}
            {alone ? <a href="/components" className={K.cn(navLink, "mt-4 underline")}>Show everything</a> : <p className="mt-4 px-3 pb-1 text-xs text-ink-muted">Older design system</p>}
            {/* A jump on this page folds the phone list away, so it doesn't cover the part it jumped to. */}
            {older.map((s) => <a key={s.name} href={`#${s.name}`} className={navLink} onClick={() => setListed(false)}>{s.name}</a>)}
          </nav>
        </aside>
        <div className="flex min-w-0 flex-col gap-16">
          {shown.map((e) => <LibraryEntry key={e.id} entry={e} />)}
          {alone && shown.length === 0 && <p>No component is called “{alone}”.</p>}
          {/* Phones: clear of the sticky search bar (68px and its rule) on a jump or a visit to its #address. */}
          {older.map((s) => (
            <section key={s.name} id={s.name} className="motion-scroll-reveal flex scroll-mt-24 flex-col gap-6 md:scroll-mt-8">
              <K.Heading size="title">{s.name}</K.Heading>
              {s.render()}
            </section>
          ))}
        </div>
      </div>
    </Shell>
  );
}
