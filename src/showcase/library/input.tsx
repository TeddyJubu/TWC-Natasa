import * as React from "react";
import { CodeInput, Field, Input, LineField, PasswordField, SearchField, Stepper, Textarea } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Line({ start }: { start: string }) {
  const [value, setValue] = React.useState(start);
  return <Field label="Currently" className="w-full"><LineField value={value} onValue={setValue} /></Field>;
}
function Search({ start = "", busy, compact }: { start?: string; busy?: boolean; compact?: boolean }) {
  const [value, setValue] = React.useState(start);
  return <SearchField aria-label="Search members" placeholder="Search by name or craft" value={value} onValue={setValue} busy={busy} compact={compact} className="w-full" />;
}
function Code({ start = "", error }: { start?: string; error?: string }) {
  const [value, setValue] = React.useState(start);
  const [wrong, setWrong] = React.useState(error);
  return <Field label="Six-digit code" hint="From the email we sent you." error={wrong} announce={false}><CodeInput value={value} onValue={(next) => { setValue(next); setWrong(undefined); }} /></Field>;
}
function Count({ start, error }: { start: string; error?: string }) {
  const [value, setValue] = React.useState(start);
  return <Field label="Guests" error={error} announce={false}><Stepper value={value} onValue={setValue} min={0} max={5} /></Field>;
}
/** A field with suggestions: they come as she types, or with the down arrow, and the field shows no marker of its own. */
function Suggest() {
  const list = React.useId();
  return (
    <Field label="Category" hint="Pick one in use, or type a new one." className="w-full">
      {(p) => (
        <>
          <Input {...p} list={list} autoComplete="off" placeholder="Supper, Workshop…" />
          <datalist id={list}>{["Supper", "Workshop", "Studio visit", "Walk"].map((c) => <option key={c} value={c} />)}</datalist>
        </>
      )}
    </Field>
  );
}
const box = "w-72 max-w-full";

const entry: Entry = {
  id: "input", name: "Text fields", group: "Forms", source: "src/ui/input.tsx",
  use: "Input for one line, Textarea for several, LineField when one line may run long, Stepper for a small number, SearchField, PasswordField and CodeInput for what they say. Inside a Field.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`Input and Textarea, ${on} pages`} on={on}>
          <State name="empty" className={box}><Field label="Name" className="w-full"><Input placeholder="Your name" /></Field></State>
          <State name="disabled" className={box}><Field label="Name" className="w-full"><Input disabled defaultValue="Ana Reyes" /></Field></State>
          <State name="locked" className={box}><Field label="Address" hint="In use, so it stays." className="w-full"><Input locked defaultValue="greenpoint-supper" /></Field></State>
          <State name="invalid" className={box}><Field label="Name" error="Add your name." announce={false} className="w-full"><Input /></Field></State>
          <State name="textarea" className={box}><Field label="Tell us more" className="w-full"><Textarea placeholder="A few sentences" /></Field></State>
          <State name="suggestions (list)" className={box}><Suggest /></State>
        </Stage>
      ))}
      <Stage title="bare · the card round it is the field (ui-bare)" on="app">
        <State name="empty" className={box}><div className="ui-bare w-full border-2 border-sb-ink p-4"><Textarea bare aria-label="Post" placeholder="Share news" /></div></State>
        <State name="invalid" className={box}><div className="ui-bare w-full border-2 border-sb-ink p-4"><Textarea bare aria-label="Post" aria-invalid placeholder="Share news" /></div></State>
      </Stage>
      <Stage title="Dates, times, numbers and colours" on="app">
        <State name='type="date"' className={box}><Field label="Date" className="w-full"><Input type="date" defaultValue="2027-01-14" /></Field></State>
        <State name='type="time"' className={box}><Field label="Starts" className="w-full"><Input type="time" defaultValue="18:30" /></Field></State>
        <State name='type="datetime-local"' className={box}><Field label="Opens" className="w-full"><Input type="datetime-local" defaultValue="2027-01-14T18:30" /></Field></State>
        <State name='type="number"' className={box}><Field label="Places" className="w-full"><Input type="number" min={1} defaultValue={24} /></Field></State>
        <State name='type="color"' className={box}><Field label="Colour" className="w-full"><Input type="color" defaultValue="#63d873" /></Field></State>
      </Stage>
      <Stage title="Soft, for many fields in one card" on="app">
        <State name="empty" className={box}><Input soft aria-label="Place" placeholder="City or place" /></State>
        <State name="wrapped" className={box}><LineField soft aria-label="What you do" value="Small-batch tableware for restaurants and homes" onValue={() => {}} /></State>
        <State name="textarea" className={box}><Textarea soft aria-label="How it started" placeholder="A few sentences" /></State>
        <State name="search" className={box}><SearchField soft aria-label="Search mail" placeholder="Search mail" value="" onValue={() => {}} /></State>
        <State name="bare, in a frame" className={box}><div className="ui-frame p-3"><Textarea bare aria-label="Your reply" placeholder="Write your reply…" /></div></State>
        <State name="invalid" className={box}><Input soft aria-label="Link" aria-invalid defaultValue="not a link" /></State>
      </Stage>
      <Stage title="LineField" on="app">
        <State name="one line" className={box}><Line start="Baking for a wedding" /></State>
        <State name="wrapped" className={box}><Line start="Baking for a wedding in Red Hook, looking for a florist, and learning to make croissants" /></State>
      </Stage>
      <Stage title="SearchField" on="app">
        <State name="empty" className={box}><Search /></State>
        <State name="with words" className={box}><Search start="ceramics" /></State>
        <State name="busy" className={box}><Search start="ceramics" busy /></State>
        <State name="compact" className={box}><Search start="ceramics" compact /></State>
      </Stage>
      <Stage title="Stepper">
        <State name="at its least"><Count start="0" /></State>
        <State name="between"><Count start="2" /></State>
        <State name="at its most"><Count start="5" /></State>
        <State name="invalid"><Count start="9" error="Bring at most 5." /></State>
        <State name="disabled"><Stepper aria-label="Guests" value="1" onValue={() => {}} disabled /></State>
      </Stage>
      <Stage title="PasswordField">
        <State name="hidden" className={box}><Field label="Password" className="w-full"><PasswordField defaultValue="correct horse" /></Field></State>
        <State name="invalid" className={box}><Field label="New password" hint="At least 8 characters." error="Use at least 8 characters." announce={false} className="w-full"><PasswordField autoComplete="new-password" defaultValue="short" /></Field></State>
      </Stage>
      <Stage title="CodeInput" on="app">
        <State name="empty" className="max-w-full"><Code /></State>
        <State name="part-way" className="max-w-full"><Code start="482" /></State>
        <State name="wrong" className="max-w-full"><Code start="482913" error="That code didn’t work. Use the newest one." /></State>
      </Stage>
    </>
  ),
};
export default entry;
