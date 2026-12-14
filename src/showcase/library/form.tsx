import * as React from "react";
import { Button, Choices, ErrorSummary, Field, FormActions, FormAlert, FormSection, Input, Notice, StepProgress } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const STEPS = ["About", "Work", "Community", "Events", "Contact", "Guidelines", "Finish"];
function ProgressDemo({ start = 3, toFix = 0 }: { start?: number; toFix?: number }) {
  const [step, setStep] = React.useState(start);
  return (
    <div className="w-full">
      <StepProgress steps={STEPS} step={step} label="Application sections" count={<>{step * 3} of 21 <span className="max-sm:hidden">required </span>answered</>}
        fix={toFix ? { count: toFix, href: "#fix", onClick: () => undefined } : undefined} />
      <div className="flex gap-3"><Button size="compact" variant="outline" disabled={step === 1} onClick={() => setStep(step - 1)}>Back</Button><Button size="compact" disabled={step === STEPS.length} onClick={() => setStep(step + 1)}>Next</Button></div>
    </div>
  );
}

const ALL = [{ key: "name", question: "Full name", message: "Add your name.", targetId: "s-name" }, { key: "email", question: "Email", message: "Enter an email address, like name@example.com.", targetId: "s-email" }, { key: "area", question: "Your area", message: "Choose one option." }];
function SummaryDemo() {
  const [n, setN] = React.useState(3);
  return (
    <div className="flex w-full flex-col items-start gap-3">
      <ErrorSummary errors={ALL.slice(0, n)} onGo={() => undefined} className="w-full" />
      <Button size="compact" variant="outline" onClick={() => setN(n ? n - 1 : 3)}>{n ? "Fix one" : "Start again"}</Button>
    </div>
  );
}
function ActionsDemo() {
  const [at, setAt] = React.useState<"rest" | "busy" | "done">("rest");
  React.useEffect(() => {
    if (at !== "busy") return undefined;
    const t = setTimeout(() => setAt("done"), 1400);
    return () => clearTimeout(t);
  }, [at]);
  return <FormActions status={at === "done" ? "Saved." : undefined} note="We reply within a few days."><Button busy={at === "busy"} busyLabel="Sending…" onClick={() => setAt("busy")}>Send my application</Button><Button variant="outline" onClick={() => setAt("rest")}>Start over</Button></FormActions>;
}

const entry: Entry = {
  id: "form", name: "Form pieces", group: "Forms", source: "src/ui/form.tsx",
  use: "What a form says besides its questions: a notice, the answers to fix, how far she is, its numbered sections and its last row.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`Notice, ${on} pages`} on={on}>
          <State name="plain" className="w-80 max-w-full"><Notice title="Privacy and membership" className="w-full"><p>Only the team reads your application.</p></Notice></State>
          <State name="mint" className="w-80 max-w-full"><Notice tone="mint" role="status" title="Check your inbox" className="w-full"><p>We sent a link to confirm your email.</p></Notice></State>
          <State name="danger" className="w-80 max-w-full"><Notice tone="danger" role="alert" title="We couldn’t send that yet" className="w-full"><p>Check your connection, then try again.</p></Notice></State>
          <State name="FormAlert" className="w-80 max-w-full"><FormAlert className="w-full">That email and password don’t match.</FormAlert></State>
        </Stage>
      ))}
      <Stage title="ErrorSummary" className="twc-form"><State name="fix them one by one" className="w-full"><SummaryDemo /></State></Stage>
      <Stage title="StepProgress"><State name="press Next" className="w-full"><ProgressDemo /></State></Stage>
      <Stage title="StepProgress with answers to fix"><State name="2 to fix" className="w-full"><ProgressDemo start={5} toFix={2} /></State></Stage>
      <Stage title="FormSection" className="twc-form">
        <FormSection index="01 — About" title="About you" description="The basics, so we know who we are writing to.">
          <Field label="Full name" data-question="Full name"><Input /></Field>
          <Choices name="s-areas" legend="Where do you live?" hint="Choose any" options={["North Brooklyn", "Queens", "Uptown"]} data-question="Where do you live?" />
        </FormSection>
      </Stage>
      <Stage title="FormActions"><State name="press Send" className="w-full"><ActionsDemo /></State></Stage>
    </>
  ),
};
export default entry;
