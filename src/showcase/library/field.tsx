import * as React from "react";
import { Button, Checkbox, Choices, Field, Input, Select, Textarea, TextButton, Toggle } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Press it: the error opens under the field, and goes as she types. */
function ErrorDemo() {
  const [value, setValue] = React.useState("");
  const [error, setError] = React.useState("");
  return (
    <form method="post" noValidate className="flex w-80 max-w-full flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setError(value.includes("@") ? "" : "Enter an email address, like name@example.com."); }}>
      <Field label="Email" hint="We only write about your application." error={error}>
        <Input type="email" value={value} onChange={(e) => { setValue(e.target.value); setError(""); }} placeholder="name@example.com" />
      </Field>
      <Button type="submit" variant="outline" className="self-start">Check it</Button>
    </form>
  );
}

function CounterDemo({ start, max }: { start: string; max: number }) {
  const [value, setValue] = React.useState(start);
  return (
    <Field label="About you" hint="On your card." count={value.length} max={max} className="w-80 max-w-full">
      <Textarea rows={3} maxLength={max} value={value} onChange={(e) => setValue(e.target.value)} />
    </Field>
  );
}

const box = "w-72 max-w-full";
const entry: Entry = {
  id: "field", name: "Field", group: "Forms", source: "src/ui/field.tsx",
  use: "Around every control: its name, hint, counter and error, wired to it. A child that isn’t the control itself takes them as a function.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`States, ${on} pages`} on={on}>
          <State name="rest" className={box}><Field label="Full name" className="w-full"><Input placeholder="Your name" /></Field></State>
          <State name="hint" className={box}><Field label="Instagram" hint="Just the handle, no link." optional className="w-full"><Input defaultValue="@thewomenscollective" /></Field></State>
          <State name="required" className={box}><Field label="City" required className="w-full"><Input /></Field></State>
          <State name="error" className={box}><Field label="Email" hint="We only write about your application." error="Enter an email address, like name@example.com." announce={false} className="w-full"><Input type="email" defaultValue="name@" /></Field></State>
          <State name="aside" className={box}><Field label="Password" aside={<TextButton look="inline">Forgot password?</TextButton>} className="w-full"><Input type="password" defaultValue="password" /></Field></State>
        </Stage>
      ))}
      <Stage title="An error arriving and leaving"><State name="press, then type" className="max-w-full"><ErrorDemo /></State></Stage>
      <Stage title="The counter" on="app">
        <State name="plenty left" className="max-w-full"><CounterDemo start="I run a small studio." max={120} /></State>
        <State name="near the limit" className="max-w-full"><CounterDemo start={"I run a small studio in Greenpoint and host a dinner every month."} max={70} /></State>
        <State name="full" className="max-w-full"><CounterDemo start={"I run a small studio in Greenpoint and host dinner"} max={50} /></State>
      </Stage>
      {(["ink", "cobalt"] as const).map((on) => (
        <Stage key={on} title={`On ${on}`} on={on} className={on === "ink" ? "twc-c-ink" : "twc-arch--cobalt"}>
          <State name="field" className={box}><Field label="Email" hint="Once a week." optional className="w-full"><Input placeholder="name@example.com" /></Field></State>
          <State name="error" className={box}><Field label="Email" error="Add your email." announce={false} className="w-full"><Input /></Field></State>
          <State name="select" className={box}><Field label="Area" className="w-full"><Select defaultValue=""><option value="">Choose one</option><option value="queens">Queens</option></Select></Field></State>
          <State name="pills" className={box}><Choices legend="When suits you?" name={`${on}-when`} type="radio" defaultValue="evenings" options={[{ value: "mornings", label: "Mornings" }, { value: "evenings", label: "Evenings" }]} /></State>
          <State name="a tick and a switch" className={box}><Checkbox defaultChecked label="Send me the letter" description="You can stop any time." /><Toggle compact label="On my card" defaultChecked /></State>
        </Stage>
      ))}
    </>
  ),
};
export default entry;
