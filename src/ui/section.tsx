// The signed-in pages' sections and their rows, and Panel. Look: section.css.
import * as React from "react";
import { Link, type LinkComponent } from "@tanstack/react-router";
import { cn } from "@/index";
import { Button } from "./button";
import { Changing } from "./change";
import { Icon, type IconName } from "./icon";
import { TextButton } from "./link";

/**
 * A section under a hairline ink rule: a serif title with its line and its action, then the body. `rows` puts the
 * children (or a list's items) on hairlines under a second rule; `rule` draws that rule alone. `side` is the one of a
 * side column: a bold sans title, no rules. `id` makes it a link's target.
 * `look` is for a section that is one of several under a `Chapter`, its title an h3: `part` has no rule of its own,
 * `card` is a white card with an ink edge, `stone` a stone one. They take an `eyebrow` over the title and, the cards, an
 * `icon` at the end of its line.
 */
export function Section({ id, title, subtitle, action, eyebrow, icon, look, rule, rows, side, className, children }: {
  id?: string; title: string; subtitle?: React.ReactNode; action?: React.ReactNode; eyebrow?: React.ReactNode; icon?: IconName; look?: "part" | "card" | "stone";
  rule?: boolean; rows?: boolean; side?: boolean; className?: string; children?: React.ReactNode;
}) {
  const headingId = React.useId();
  const Title = look ? "h3" : "h2";
  return (
    <section id={id} aria-labelledby={headingId} className={cn("air-card", look && `air-card--${look}`, side && "air-card--side", className)}>
      {(eyebrow || icon) && <p className="air-card__eye"><span>{eyebrow}</span>{icon && <Icon name={icon} />}</p>}
      <header className={cn("air-ch", (rule || rows) && "air-ch--ruled")}>
        <div className="min-w-0">
          <Title id={headingId}>{title}</Title>
          {subtitle && <p className="air-sub">{subtitle}</p>}
        </div>
        {action}
      </header>
      {(rule || rows) && <div className="air-rule" />}
      {rows ? <div className="air-rows">{children}</div> : children}
    </section>
  );
}

/**
 * A part of a long page that holds several sections: an ink rule, an eyebrow in mono capitals, a large serif title and,
 * across from it, a line on what is here. `label` names it where its title doesn't say what the page's menu calls it.
 */
export function Chapter({ id, label, eyebrow, title, lede, className, children }: {
  id?: string; label?: string; eyebrow: string; title: string; lede?: React.ReactNode; className?: string; children: React.ReactNode;
}) {
  const headingId = React.useId();
  return (
    <section id={id} aria-label={label} aria-labelledby={label ? undefined : headingId} className={cn("ui-chapter", className)}>
      <header className="ui-chapter__head">
        <div><p className="ui-eyebrow">{eyebrow}</p><h2 id={headingId}>{title}</h2></div>
        {lede && <p className="ui-chapter__lede">{lede}</p>}
      </header>
      {children}
    </section>
  );
}

/** A small mono heading with a hairline running on to the edge, over a row of cards. */
export const RuledHeading = ({ as: Tag = "h3", id, children }: { as?: "h2" | "h3" | "h4"; id?: string; children: React.ReactNode }) => (
  <Tag id={id} className="ui-ruled"><span>{children}</span></Tag>
);

/** "Edit" in a section's head, "Done editing" while its fields are open. It names its section to a screen reader, and only
 *  closes the fields: the page's save bar saves. */
export function EditButton({ id, card, editing, onClick }: { id?: string; card: string; editing: boolean; onClick: () => void }) {
  return (
    <Button id={id} variant="outline" size="compact" className="shrink-0" onClick={onClick}>
      <Changing value={String(editing)}><Icon name={editing ? "check" : "pencil"} />{editing ? "Done editing" : "Edit"}</Changing><span className="sr-only"> {card}</span>
    </Button>
  );
}

type Add = { field: string; onClick: () => void };
type Fact = { label: string; htmlFor?: string; icon?: IconName; empty?: boolean; add?: Add; children: React.ReactNode };

/** "Add" after an empty value, named after its field. */
const AddButton = ({ add }: { add: Add }) => <TextButton onClick={add.onClick} className="ui-add">Add<span className="sr-only"> {add.field}</span></TextButton>;

/** A label and its value on one line of a `rows` section; stacked below 1024px. `htmlFor` makes the label a real one while
 *  she edits, `empty` greys what isn't set, `add` ends it with "Add", `top` lines the label up with a tall value. `id`
 *  makes the line a link's target, and `heading` its label an h3 for a reader to land on. */
export function Row({ id, heading, label, htmlFor, icon, empty, add, top, children }: Fact & { id?: string; heading?: boolean; top?: boolean }) {
  const Label = htmlFor ? "label" : heading ? "h3" : "span";
  return (
    <div id={id} className={cn("ui-row", top && "ui-row--top")}>
      <Label htmlFor={htmlFor} className="air-lbl">{label}</Label>
      <div className="ui-row__val" data-empty={empty || undefined}>
        {icon && <Icon name={icon} />}
        <div className="min-w-0 flex-1">{children}</div>
        {add && <AddButton add={add} />}
      </div>
    </div>
  );
}

/** One cell of a grid of facts (a `<dl>`): the label over the value. Its props are Row's. */
export function FactCell({ label, htmlFor, icon, empty, add, className, children }: Fact & { className?: string }) {
  const Label = htmlFor ? "label" : "span";
  return (
    <div className={cn("air-cell", className)}>
      <dt><Label htmlFor={htmlFor} className="air-lbl">{label}</Label></dt>
      <dd className={cn("air-val", empty && "air-val--empty")}>
        {icon && !htmlFor && <Icon name={icon} />}
        <div className="min-w-0 flex-1">{children}</div>
        {add && <AddButton add={add} />}
      </dd>
    </div>
  );
}

type OpenLook = { /** An Avatar or an icon before the words. */ media?: React.ReactNode; title: React.ReactNode; note?: React.ReactNode; className?: string };
const openRow = ({ media, title, note }: OpenLook) => (
  <>
    {media}
    <span className="min-w-0 flex-1"><b>{title}</b>{note && <small>{note}</small>}</span>
    <Icon name="chevron-right" className="ui-open__go" />
  </>
);

/** A row that opens something over the page (a dialog, a panel): the whole of it is the button. */
export function OpenRow({ media, title, note, className, ...rest }: OpenLook & Omit<React.ComponentProps<"button">, "title" | "children">) {
  return <button type="button" {...rest} className={cn("ui-open", className)}>{openRow({ media, title, note })}</button>;
}

/** The same row leading to a page of this site. Typed as the router's `Link`. */
export const OpenRowLink = (({ media, title, note, className, ...rest }: OpenLook & Record<string, unknown>) =>
  <Link {...(rest as React.ComponentProps<typeof Link>)} className={cn("ui-open", className)}>{openRow({ media, title, note })}</Link>) as unknown as LinkComponent<(props: OpenLook & Omit<React.ComponentProps<"a">, "title" | "children">) => React.ReactNode>;

/** The canvas's white card with big corners and a hairline: something to read or fill in on its own. `dark` is ink. */
export function Panel({ as: Tag = "div", dark, className, ...rest }: { as?: "div" | "section" | "aside" | "article"; dark?: boolean } & React.ComponentProps<"div">) {
  return <Tag {...rest} className={cn("twc-card", dark && "twc-card--dark", className)} />;
}
