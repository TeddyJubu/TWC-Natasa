import * as React from "react";
import { QuestionsEditor } from "@/features/forms/FormEditor";
import { draftFromQuestions, type QuestionsDraft } from "@/features/forms/form-draft";
import { adminForms } from "@/showcase/admin-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const salon = adminForms[0]!;
const initial: QuestionsDraft = { name: salon.name, intro: salon.intro, thanks: salon.thanks, questions: draftFromQuestions(salon.questions).map((q, i) => ({ ...q, uid: `q${i}` })) };
// The uids are fixed here (the editor makes random ones), so the server's page and the browser's agree.

/** The sheet as a form's Questions tab holds it: a save marks the words as saved. */
function Editor({ error }: { error?: string }) {
  const [saved, setSaved] = React.useState(initial);
  const [done, setDone] = React.useState(false);
  return <QuestionsEditor idPrefix={error ? "spec-qe-err" : "spec-qe"} initial={saved} saved={done} error={error ?? null}
    onSave={(d) => { setSaved(d); setDone(true); }} onDirty={(dirty) => { if (dirty) setDone(false); }} />;
}

const entry: Entry = {
  id: "admin-form-editor", name: "QuestionsEditor", group: "Admin", source: "src/features/forms/FormEditor.tsx",
  use: "A custom form’s Questions tab and a new form: its name, words and questions, each with a type, choices and Required.",
  render: () => (
    <>
      <Stage title="Editing" on="app" className="block"><State name="change a question, then Save" className="w-full"><Editor /></State></Stage>
      <Stage title="Refused" on="app" className="block"><State name="the server’s sentence" className="w-full"><Editor error="Two questions have the same label." /></State></Stage>
    </>
  ),
};
export default entry;
