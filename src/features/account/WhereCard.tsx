import * as React from "react";
import { formatCatalogueNumber, initials } from "@/index";
import { EditButton, Empty, Field, Icon, Img, Section, Select, TextButton } from "@/ui";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import { pickerNames } from "@/features/neighborhoods/options";
import { PLACES } from "@/features/neighborhoods/places";
import { PROFILE_FORM, WHERE_PICKER_ID, editButtonId, type ProfileEditor } from "./helpers";
import { NeighborhoodMap } from "./NeighborhoodMap";

/** How much of the window's foot the profile's save bar (and its shadow) takes once her choice brings it up. */
const SAVE_BAR_ROOM = 140;
/**
 * The room the picker needs clear at the window's foot: the floating save bars already up (the Lexicon's, stacked;
 * `--twc-savebar-h`, which save-bar.tsx keeps) plus the profile's, which her choice brings up.
 */
const footRoom = () => (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--twc-savebar-h")) || 0) + SAVE_BAR_ROOM;

/**
 * Her pin on the collective's map: the neighborhood's centre, never an address. Shows what is saved; Edit opens the
 * neighborhood picker here, in the card (owner's decision, 2026-12-16), into the page's one draft: the Directory card's
 * select is the same field, so the two never disagree, and the save bar saves it. Its ZIP, stop and neighbors are in the
 * first column of the page (AccountHeader.tsx).
 */
export function WhereCard({ editor, hood, approved, avatar, hoodList }: {
  editor: ProfileEditor; hood: string | null; approved: boolean; avatar?: string; hoodList: Neighborhood[];
}) {
  const { card } = editor;
  const slug = hoodList.find((h) => h.name === hood)?.slug;
  const place = slug ? PLACES[slug] : undefined;
  const work = [card.business, card.specialty].filter((x) => x.trim()).join(" · ");
  const editing = editor.isEditing("where");
  // Opening lands focus on the picker; Done and Cancel hand it back to Edit. `before` is her choice as the picker opened, and what was saved then.
  const [focus, setFocus] = React.useState<"picker" | "edit" | null>(null);
  const before = React.useRef({ choice: card.neighborhood, hood });
  React.useLayoutEffect(() => {
    if (!focus) return;
    const el = document.getElementById(focus === "picker" ? WHERE_PICKER_ID : editButtonId("where"));
    el?.focus();
    // Opened low on the screen, the picker would sit under the save bars: bring it up just clear of them.
    if (focus === "picker" && el) {
      const under = el.getBoundingClientRect().bottom - (window.innerHeight - footRoom());
      if (under > 0) window.scrollBy({ top: under + 16 });
    }
    setFocus(null);
  }, [focus]);
  const open = () => { before.current = { choice: card.neighborhood, hood }; if (!editing) editor.toggle("where"); setFocus("picker"); };
  const close = () => { if (editor.isEditing("where")) editor.toggle("where"); setFocus("edit"); };
  // One saved meanwhile beside her star stays.
  const cancel = () => {
    const back = before.current.choice === before.current.hood ? hood : before.current.choice;
    if (card.neighborhood !== back) editor.set({ neighborhood: back });
    close();
  };
  const edit = <EditButton id={editButtonId("where")} card="where you belong" editing={editing} onClick={editing ? close : open} />;
  const picker = editing && <Picker editor={editor} hood={hood} hoodList={hoodList} onCancel={cancel} />;

  if (!hood) {
    return (
      <Section id="where" look="part" eyebrow="Your pin on the map of neighbors" title="Where you belong" action={edit}>
        {picker || (
          <Empty icon="map-pin" title="No neighborhood yet" action={<TextButton look="tool" onClick={open}>Choose your neighborhood</TextButton>}>
            {card.status === "declined" ? "Choose yours and your pin goes on the map." : "Choose yours and your pin goes on the map, next to the neighbors you’ll meet first."}
          </Empty>
        )}
      </Section>
    );
  }

  return (
    <Section id="where" look="part" eyebrow="Your pin on the map of neighbors" title="Where you belong" action={edit}>
      {picker}
      {place ? (
        <NeighborhoodMap center={place.center} label={hood}>
          <div className="air-map-pin">
            <div className="air-map-pop">
              {approved && card.catalogue_number !== null && <span className="air-lbl">Member No. {formatCatalogueNumber(card.catalogue_number)}</span>}
              <b>{card.full_name}</b>
              {work && <small>{work}</small>}
            </div>
            <div aria-hidden className="air-map-face">{initials(card.full_name)}<Img src={avatar} alt="" className="absolute inset-0" /></div>
          </div>
          <p aria-hidden className="air-map-hood"><Icon name="map-pin" className="size-3" />{hood} · {place.zip}</p>
        </NeighborhoodMap>
      ) : <p className="me-quiet">{hood}. We don’t have a map of it yet.</p>}
    </Section>
  );
}

/**
 * The neighborhood picker, in the card: the same draft field as the Directory card's select (one value, one save path).
 * Escape (with its list shut) or Cancel puts back her choice from when it opened.
 */
function Picker({ editor, hood, hoodList, onCancel }: { editor: ProfileEditor; hood: string | null; hoodList: Neighborhood[]; onCancel: () => void }) {
  const chosen = editor.card.neighborhood;
  // Active neighborhoods, plus hers if an admin has since deactivated it (as the Directory card offers them).
  const options = pickerNames(hoodList, chosen ?? []);
  const hint = chosen === hood ? (hood ? "Choose another and your pin moves when you save." : "Your pin goes on the map when you save.")
    : !chosen ? "Your pin comes off the map when you save." : hood ? `Your pin moves to ${chosen} when you save.` : `Your pin goes on the map in ${chosen} when you save.`;
  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.key === "Escape" && t.id === WHERE_PICKER_ID && t.getAttribute("aria-expanded") !== "true") { e.preventDefault(); onCancel(); }
  };
  return (
    <div className="air-where-pick" onKeyDown={onKeyDown}>
      <Field
        id={WHERE_PICKER_ID} label="Your neighborhood" hint={hint}
        aside={<TextButton look="tool" className="twc-hit" onClick={onCancel}>Cancel<span className="sr-only"> choosing your neighborhood</span></TextButton>}
      >
        <Select form={PROFILE_FORM} value={chosen ?? ""} onValueChange={(next) => editor.set({ neighborhood: next || null })}>
          <option value="">Choose your neighborhood</option>
          {options.map((x) => <option key={x}>{x}</option>)}
        </Select>
      </Field>
    </div>
  );
}
