// "Where do you live?" on the Cover step (owner's request, 2026-12-21): she types her address, ZIP code or neighborhood, the
// server finds it among the club's own neighborhoods (place-match.ts: no AI, no third party) and she confirms the one it
// found, with the constellation it puts her in. What she types is thrown away: only the neighborhood she confirms is
// kept, saved by the panel's own Save exactly as the list's choice always was, and the list stays as the way to pick as
// before. The Directory card's and Where you belong's pickers are still the list.
import * as React from "react";
import { Button, Field, FilterPills, FormAlert, LineField, Select, TextButton, TextLink } from "@/ui";
import { conName } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { useFindNeighborhood } from "@/features/neighborhoods/mutations";
import type { PlaceAnswer, PlaceOption } from "@/features/neighborhoods/place-match";
import { errorMessage } from "./helpers";

/** What choosing a neighborhood does to her constellation, in words. */
const puts = (con: PlaceOption["con"]) => (con ? `That puts you in ${conName(con)}.` : "It isn’t in one of our five constellations yet.");
/** As much as the field takes (the server reads up to 300): an address is shorter. */
const FIELD_MAX = 200;
const LIST_ANYWAY = "Choose your neighborhood from the list.";
const NOT_LISTED = "Choose the closest one from the list, or skip this for now.";

/** The one line the answer says, read out when it arrives. Nothing in it is what she typed: only our own names. */
function answerWords(answer: PlaceAnswer): string {
  switch (answer.kind) {
    case "empty": return "Type your address, ZIP code or neighborhood first.";
    case "sure": return `Did you mean ${answer.hood.name}? ${puts(answer.hood.con)}`;
    case "unsure": {
      const [first] = answer.options;
      if (answer.options.length === 1) return `Is this your neighborhood? ${puts(first!.con)}`;
      const same = answer.options.every((o) => o.con === first!.con);
      return `Which of these is yours? ${same ? (first!.con ? `All of them are in ${conName(first!.con)}.` : "None of them is in one of our five constellations yet.") : "Each is shown with its constellation."}`;
    }
    case "con":
      if (answer.via === "zip") return `That ZIP code is in ${conName(answer.con)}. ${LIST_ANYWAY}`;
      if (answer.via === "name") return `${conName(answer.con)} has more than one neighborhood. ${LIST_ANYWAY}`;
      return `${answer.place} is in ${conName(answer.con)}, but it isn’t on our list of neighborhoods yet. ${NOT_LISTED}`;
    case "outside": return `That ZIP code isn’t in one of our five constellations yet. ${LIST_ANYWAY}`;
    case "none": return "We couldn’t find a neighborhood for that. Check the spelling, try your ZIP code, or choose your neighborhood from the list.";
  }
}

/** What she has chosen, said back with the constellation it puts her in. */
const chosenWords = (name: string) => `${name}. ${puts(conOf(name) ?? null)}`;

/**
 * `value` is the neighborhood she has chosen (the panel's own answer, "" for none) and `onValue` sets it; `names` is the
 * list she may still pick from. `id` is the text field's.
 */
export function NeighborhoodFinder({ id, value, onValue, names }: { id: string; value: string; onValue: (name: string) => void; names: string[] }) {
  const [text, setText] = React.useState("");
  const [answer, setAnswer] = React.useState<PlaceAnswer | null>(null);
  // The list is the fallback: it opens when the search can't settle it, or when she asks for it.
  const [list, setList] = React.useState(false);
  const [toList, setToList] = React.useState(false);
  const find = useFindNeighborhood();
  const listId = `${id}-list`;

  // Asking for the list takes the button away, so focus goes to the list.
  React.useEffect(() => {
    if (!toList) return;
    document.getElementById(listId)?.focus();
    setToList(false);
  }, [toList, listId]);

  const choose = (name: string) => { onValue(name); if (name) setText(""); };
  const search = () => {
    const typed = text.trim();
    if (!typed || find.isPending) return;
    // A new look starts over: what she had chosen waits for her to confirm again.
    onValue("");
    setAnswer(null);
    find.mutate(typed, {
      onSuccess: (next) => { setAnswer(next); if (next.kind !== "sure") setList(true); },
      onError: () => setList(true),
    });
  };

  const offered = answer?.kind === "sure" ? [answer.hood] : answer?.kind === "unsure" ? answer.options : [];
  const sameCon = offered.every((o) => o.con === offered[0]?.con);
  const label = (o: PlaceOption) => (answer?.kind === "sure" ? `Yes, ${o.name}` : sameCon || !o.con ? o.name : `${o.name} (${conName(o.con)})`);
  const said = value ? chosenWords(value) : find.isPending ? "" : answer ? answerWords(answer) : "";

  return (
    <div className="me-find">
      <Field
        id={id} label="Your address, ZIP code or neighborhood"
        hint="Type it any way you like; small typos are fine. We look it up once and don’t keep what you type. The map shows your neighborhood, never your address."
      >
        {(control) => (
          <div className="me-find__row">
            <LineField
              {...control} value={text} onValue={setText} maxLength={FIELD_MAX}
              autoComplete="off" spellCheck={false} autoCapitalize="words" enterKeyHint="search"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); search(); } }}
            />
            <Button variant="outline" size="compact" busy={find.isPending} busyLabel="Looking…" disabled={!text.trim() && !find.isPending} onClick={search}>Find my neighborhood</Button>
          </div>
        )}
      </Field>
      {/* Always there, so each answer is announced as it arrives; what she can do about it sits outside it. */}
      <p role="status" aria-live="polite" className="me-find__said" data-chosen={value ? "" : undefined}>{said}</p>
      {find.isError && <FormAlert>{errorMessage(find.error)}</FormAlert>}
      {offered.length > 0 && (
        <FilterPills label={answer?.kind === "sure" ? "Confirm your neighborhood" : "Neighborhoods that match"} options={offered.map((o) => ({ value: o.name, label: label(o) }))} value={value} onChange={choose} />
      )}
      {answer?.kind === "outside" && !value && (
        <p className="me-find__next"><TextLink look="tool" to="/constellations">Get the letter and hear first when the Collective reaches you</TextLink></p>
      )}
      {list ? (
        <Field id={listId} label="Or choose from the list">
          <Select value={value} onValueChange={choose}>
            <option value="">Choose your neighborhood</option>
            {names.map((x) => <option key={x}>{x}</option>)}
          </Select>
        </Field>
      ) : (
        <TextButton look="tool" className="me-find__list" onClick={() => { setList(true); setToList(true); }}>Choose from the list instead</TextButton>
      )}
    </div>
  );
}
