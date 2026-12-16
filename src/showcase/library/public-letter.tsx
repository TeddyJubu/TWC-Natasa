import { NewsletterSignup } from "@/features/newsletter/NewsletterSignup";
import { FindConstellation } from "@/app/canvas/FindConstellation";
import { Letter } from "@/app/canvas/Letter";
import { refuses, sendsSlowly } from "@/showcase/public-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "public-letter", name: "Letter sign-up and zip search", group: "Public sections", source: "src/features/newsletter/NewsletterSignup.tsx",
  use: "The letter's email-only sign-up (#letter on the home page and /membership) and Find your constellation (/constellations, /join's area step). Try 11222, 10001 or 1234.",
  render: () => (
    <>
      <Stage title="The letter">
        <State name="signs up" className="w-full max-w-[420px]"><NewsletterSignup send={sendsSlowly} /></State>
        <State name="refused" className="w-full max-w-[420px]"><NewsletterSignup send={refuses} /></State>
      </Stage>
      <Stage title="The letter with the spotlight-partner card (the home page; /membership draws the letter alone)" className="block p-0 sm:p-0"><Letter partner send={sendsSlowly} /></Stage>
      <Stage title="Find your constellation" className="block p-0 sm:p-0"><FindConstellation sendLetter={sendsSlowly} /></Stage>
    </>
  ),
};
export default entry;
