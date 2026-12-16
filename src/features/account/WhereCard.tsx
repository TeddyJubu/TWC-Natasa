import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn, formatCatalogueNumber, initials } from "@/index";
import { EditButton, Empty, Field, Icon, Img, Section, Select, TextButton } from "@/ui";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import { pickerNames } from "@/features/neighborhoods/options";
import { PLACES, formatCoords } from "@/features/neighborhoods/places";
import { areaOfPlace } from "@/features/applications/schema";
import { eventsQuery } from "@/features/events/queries";
import { introsQuery } from "@/features/members/queries";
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
 * Her pin on the collective's map: the neighborhood's centre (never an address), its post (ZIP, nearest stop), where
 * it gathers and how many listed neighbors live there. Shows what is saved; Edit opens the neighborhood picker here, in
 * the card (owner's decision, 2026-12-16), into the page's one draft: the Directory card's select is the same field, so
 * the two never disagree, and the save bar saves it. Rows whose facts we don't have are dropped.
 */
export function WhereCard({ editor, userId, hood, approved, avatar, hoodList }: {
  editor: ProfileEditor; userId: string; hood: string | null; approved: boolean; avatar?: string; hoodList: Neighborhood[];
}) {
  const { card } = editor;
  const slug = hoodList.find((h) => h.name === hood)?.slug;
  const place = slug ? PLACES[slug] : undefined;
  const borough = areaOfPlace(hood)?.borough;
  // Both share their cards' caches (Gatherings, Introductions); members only, like those cards.
  const events = useQuery({ ...eventsQuery, ...(approved && !!hood ? {} : { enabled: false }) }).data ?? [];
  const intros = useQuery({ ...introsQuery(userId, hood), ...(approved && !!hood ? {} : { enabled: false }) }).data;
  const gathersAt = events.find((e) => e.neighborhood === hood)?.location;
  // Introductions return at most four, so four means "four or more".
  const near = intros?.filter((m) => m.neighborhood === hood).length;
  const neighbors = near === undefined ? null : near === 0 ? "Just you, for now" : near >= 4 ? "4+ neighbors" : `${near} neighbor${near === 1 ? "" : "s"}`;
  const work = [card.business, card.specialty].filter((s) => s.trim()).join(" · ");
  const editing = editor.isEditing("where");
  // Opening lands focus on the picker; Done and Cancel hand it back to Edit. `before` is her choice as the picker opened.
  const [focus, setFocus] = React.useState<"picker" | "edit" | null>(null);
  const before = React.useRef(card.neighborhood);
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
  const open = () => { before.current = card.neighborhood; if (!editing) editor.toggle("where"); setFocus("picker"); };
  const close = () => { if (editor.isEditing("where")) editor.toggle("where"); setFocus("edit"); };
  const cancel = () => { if (card.neighborhood !== before.current) editor.set({ neighborhood: before.current }); close(); };
  const edit = <EditButton id={editButtonId("where")} card="where you belong" editing={editing} onClick={editing ? close : open} />;
  const picker = editing && <Picker editor={editor} hood={hood} hoodList={hoodList} onCancel={cancel} />;

  if (!hood) {
    return (
      <Section id="where" title="Where you belong" subtitle="Your pin on the collective’s map of neighbors" action={edit}>
        {picker || (
          <Empty icon="map-pin" title="No neighborhood yet" action={<TextButton look="tool" onClick={open}>Choose your neighborhood</TextButton>}>
            {card.status === "declined" ? "Choose yours and your pin goes on the map." : "Choose yours and your pin goes on the map, next to the neighbors you’ll meet first."}
          </Empty>
        )}
      </Section>
    );
  }

  return (
    <Section id="where" title="Where you belong" subtitle="Your pin on the collective’s map of neighbors" action={edit}>
      {picker}
      <div className={cn("air-where", !place && "air-where--nomap")}>
        {place && (
          <NeighborhoodMap center={place.center} label={hood}>
            <div className="air-map-pin">
              <div className="air-map-pop">
                {approved && card.catalogue_number !== null && <span className="air-lbl">Member No. {formatCatalogueNumber(card.catalogue_number)}</span>}
                <b>{card.full_name}</b>
                {work && <small>{work}</small>}
              </div>
              <div aria-hidden className="air-map-pulse" />
              <div aria-hidden className="air-map-face">{initials(card.full_name)}<Img src={avatar} alt="" className="absolute inset-0" /></div>
            </div>
            <p aria-hidden className="air-map-hood"><Icon name="map-pin" className="size-3" />{hood} · {place.zip}</p>
          </NeighborhoodMap>
        )}
        <div className="air-post-col">
          <span className="air-lbl">Home post</span>
          <p className="air-post-name">{hood}</p>
          <p className="air-post-city">{borough ? `${borough}, ` : ""}New York{place ? ` ${place.zip}` : ""}</p>
          {place && <p className="air-post-coords">{formatCoords(place.center)}</p>}
          <dl className="air-rule mt-5">
            {place && (
              <div className="air-mrow">
                <dt className="air-lbl">Nearest stop</dt>
                <dd className="flex items-center gap-1.5">
                  {place.stop}
                  <span className="sr-only">, {place.lines.join(", ")} {place.lines.length === 1 ? "train" : "trains"}</span>
                  {place.lines.map((l) => <span key={l} aria-hidden className="air-train">{l}</span>)}
                </dd>
              </div>
            )}
            {gathersAt && <div className="air-mrow"><dt className="air-lbl">Gathers at</dt><dd>{gathersAt}</dd></div>}
            {neighbors && <div className="air-mrow"><dt className="air-lbl">Neighbors here</dt><dd>{neighbors}</dd></div>}
          </dl>
          <p className="air-privacy"><Icon name="lock" className="size-4" />Shown by neighborhood only — never your address.</p>
        </div>
      </div>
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
