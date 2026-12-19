// The component library's form pieces (src/ui/) for the forms whose wording the team edits: each passes its text through
// `useCopy` and takes its error from the form's `FieldErrors`, which a summary has already announced.
import * as React from "react";
import { Checkbox, Choices as ChoicesBase, Field as FieldBase, FormSection, Textarea, type ChoicesProps as ChoicesBaseProps } from "@/ui";
import { useCopy } from "@/features/form-copy/use-copy";
import { FieldErrors, checkErrorKey, sectionId } from "./form-state";
import { LIMITS } from "./schema";

export { Input, Notice, Optional, Select, type Option } from "@/ui";

/** Long answers stay well inside the 32 KB `answers` column. */
export const LongAnswer = (props: React.ComponentProps<typeof Textarea>) => <Textarea maxLength={LIMITS.text} {...props} />;

type ControlProps = { id?: string; name?: string; "aria-describedby"?: string; "aria-invalid"?: React.AriaAttributes["aria-invalid"] };

/** Labels its single child control: gives it `id` and points `aria-describedby` at the hint and any error. */
export function Field({ id, label, optional, hint, className, children }: { id: string; label: string; optional?: boolean; hint?: string; className?: string; children: React.ReactElement<ControlProps> }) {
  const t = useCopy();
  const error = React.useContext(FieldErrors).get(children.props.name ?? id);
  return <FieldBase id={id} label={t(label)} optional={optional} hint={hint && t(hint)} error={error} announce={false} className={className} data-question={t(label)}>{children}</FieldBase>;
}

export function Check(props: React.ComponentProps<typeof Checkbox>) {
  const error = React.useContext(FieldErrors).get(checkErrorKey(props.name, props.value));
  return <Checkbox {...props} error={error} announce={false} />;
}

export type ChoicesProps = Omit<ChoicesBaseProps, "legend" | "hint" | "error" | "announce"> & { legend: string; hint?: string };
/** A pill group of checkboxes or radios in a labelled fieldset. */
export function Choices({ legend, hint, ...props }: ChoicesProps) {
  const t = useCopy();
  return <ChoicesBase {...props} legend={t(legend)} hint={hint && t(hint)} error={React.useContext(FieldErrors).get(props.name)} announce={false} data-question={t(legend)} />;
}

/** One numbered form section; `index` starts with the number the progress bar follows ("03 — …"). */
export function Section({ index, title, description, children }: { index: string; title: string; description: string; children: React.ReactNode }) {
  const t = useCopy();
  return <FormSection id={sectionId(Number.parseInt(index, 10))} index={index} title={t(title)} description={t(description)}>{children}</FormSection>;
}
