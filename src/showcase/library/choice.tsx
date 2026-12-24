import * as React from "react";
import { Checkbox, ChoiceButton, ChoiceCard, ChoiceCards, Choices, ChoiceText, Radio } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const INTERESTS = ["Dinners", "Workshops", "Walks", "Book club"];
function ListDemo() {
  const [on, setOn] = React.useState(["Dinners"]);
  return (
    <div className="grid gap-1">
      <Checkbox label="Everything" checked={on.length === INTERESTS.length} indeterminate={on.length > 0 && on.length < INTERESTS.length} onChange={(e) => setOn(e.target.checked ? INTERESTS : [])} />
      <div className="grid gap-1 pl-8">{INTERESTS.map((i) => <Checkbox key={i} label={i} checked={on.includes(i)} onChange={(e) => setOn((c) => (e.target.checked ? [...c, i] : c.filter((x) => x !== i)))} />)}</div>
    </div>
  );
}
function Filters() {
  const [at, setAt] = React.useState("All");
  return <div className="flex flex-wrap gap-2">{["All", "Dinners", "Workshops"].map((f) => <ChoiceButton key={f} caps pressed={at === f} onClick={() => setAt(f)}>{f}</ChoiceButton>)}</div>;
}

const entry: Entry = {
  id: "choice", name: "Choices", group: "Forms", source: "src/ui/choice.tsx",
  use: "Checkbox for one tick, Choices for a question with several answers (pills for a word or two, rows for sentences), ChoiceButton for a filter, ChoiceCard where each answer is a page.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`Checkbox and Radio, ${on} pages`} on={on}>
          <State name="off"><Checkbox label="Send me the weekly letter" /></State>
          <State name="on"><Checkbox label="Send me the weekly letter" defaultChecked /></State>
          <State name="with a description" className="max-w-80"><Checkbox label="Show on my card" description="Members see it in the directory." defaultChecked /></State>
          <State name="disabled"><Checkbox label="Required" defaultChecked disabled /></State>
          <State name="error" className="max-w-80"><Checkbox label="I agree to the community guidelines" error="Please agree to continue." announce={false} /></State>
          <State name="radio"><div className="grid gap-2"><Radio name={`r-${on}`} label="In person" defaultChecked /><Radio name={`r-${on}`} label="On Zoom" /></div></State>
          <State name="compact"><div className="grid gap-1"><Checkbox compact label="On the bell" defaultChecked /><Checkbox compact label="By email" /></div></State>
        </Stage>
      ))}
      <Stage title="Some of a list" on="app"><State name="indeterminate"><ListDemo /></State></Stage>
      <Stage title="Choices as pills">
        <State name="checkboxes" className="max-w-md"><Choices name="interests" legend="What would you come to?" hint="Choose any" options={INTERESTS} defaultValue="Dinners" /></State>
        <State name="radios" className="max-w-md"><Choices type="radio" name="when" legend="When suits you?" options={["Mornings", "Evenings", { value: "weekend", label: "Weekends", disabled: true }]} defaultValue="Evenings" /></State>
        <State name="error" className="max-w-md"><Choices name="areas" legend="Where do you live?" options={["North Brooklyn", "Queens", "Uptown"]} error="Choose at least one option." announce={false} /></State>
        <State name="a filter"><Filters /></State>
      </Stage>
      <Stage title="Choices as a switch">
        <State name='look="switch"' className="w-96 max-w-full"><Choices look="switch" type="radio" name="switch" legend="Your answer" className="w-full" options={["Going", "Maybe", "Can’t go"]} defaultValue="Going" /></State>
        <State name="one closed" className="w-96 max-w-full"><Choices look="switch" type="radio" name="switch-closed" legend="Your answer" className="w-full" options={[{ value: "Going", label: "Going", disabled: true }, "Maybe", "Can’t go"]} defaultValue="Maybe" /></State>
      </Stage>
      <Stage title="Choices as rows" on="app">
        <State name='look="rows"' className="w-96 max-w-full"><Choices look="rows" type="radio" name="rsvp" legend="Are you coming?" className="w-full" defaultValue="yes" options={[{ value: "yes", label: "I’ll be there", description: "We’ll keep you a seat." }, { value: "maybe", label: "Maybe" }, { value: "no", label: "I can’t make it" }]} /></State>
      </Stage>
      <Stage title="Cards">
        <ChoiceCards className="w-full">
          <ChoiceCard to="/join" search={{ area: "queens" }} index={0} name="Queens" tone="twc-c-band-purple"><ChoiceText>Astoria, Long Island City and nearby</ChoiceText></ChoiceCard>
          <ChoiceCard to="/join" search={{ area: "north-brooklyn" }} index={1} name="North Brooklyn" tone="twc-c-band-lime"><ChoiceText>Greenpoint, Williamsburg and nearby</ChoiceText></ChoiceCard>
        </ChoiceCards>
        <ChoiceCards columns={1} className="w-full">
          <ChoiceCard look="band" to="/join" search={{ area: "queens" }} index={0} name="Queens" tone="twc-c-band-purple"><ChoiceText>Astoria, Long Island City and nearby</ChoiceText></ChoiceCard>
          <ChoiceCard look="band" to="/join" search={{ area: "north-brooklyn" }} index={1} name="North Brooklyn" tone="twc-c-band-lime"><ChoiceText>Greenpoint, Williamsburg and nearby</ChoiceText></ChoiceCard>
        </ChoiceCards>
      </Stage>
    </>
  ),
};
export default entry;
