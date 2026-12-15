import * as React from "react";
import { Button, FormSent } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Press Send: the form goes and the thank-you lands, with the focus on its heading. */
function SendDemo() {
  const [sent, setSent] = React.useState(false);
  if (sent) {
    return (
      <FormSent kicker="Message received" title="Thanks for reaching out.">
        <p className="text-[17px]">We’ll be in touch at rosa@example.com.</p>
        <Button variant="outline" size="compact" onClick={() => setSent(false)}>Start over</Button>
      </FormSent>
    );
  }
  return <Button onClick={() => setSent(true)}>Send message</Button>;
}

const entry: Entry = {
  id: "form-sent", name: "FormSent", group: "Forms", source: "src/ui/sent.tsx",
  use: "What stands where a public form was once it has gone: a colour field that takes the focus, so the thank-you is read out. Lime for a message, butter for an application.",
  render: () => (
    <>
      <Stage title="Tones" className="flex-col items-stretch">
        <State name="lime, large: a message (contact, partnership, event request)" className="w-full">
          <FormSent size="large" kicker="Message received" title="Thanks for reaching out." className="w-full">
            <p className="text-[17px]">We’ll be in touch at rosa@example.com.</p>
          </FormSent>
        </State>
        <State name="butter: an application, with a way to start again" className="w-full">
          <FormSent tone="butter" kicker="Application received" title="Thank you for introducing yourself." className="w-full">
            <p className="text-[17px]">We are excited to learn more about you and your work. Your application will be reviewed, and we will contact you if we need anything else.</p>
            <Button>Review another application</Button>
          </FormSent>
        </State>
        <State name="with a list" className="w-full">
          <FormSent kicker="Answers received" title="Thank you." className="w-full">
            <p className="text-[17px]">Your answers are with The Women’s Collective. We’ll be in touch before anything is published.</p>
            <ul><li>Nothing is published automatically.</li><li>This link is now closed and cannot be used again.</li></ul>
          </FormSent>
        </State>
      </Stage>
      <Stage title="Press me"><State name="lands, focus on its heading" className="w-full"><SendDemo /></State></Stage>
    </>
  ),
};
export default entry;
