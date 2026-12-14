import type * as React from "react";
import { cn } from "@/index";
import { growField } from "./app-classes";
import { GrowText } from "./GrowText";

/** A one-line text field that shows all of a long answer: the `<input>` pill (44px while it fits), growing by a line where an input would cut the text. */
export function LineField({ onValue, className, ...field }: {
  onValue: (value: string) => void;
} & Omit<React.ComponentProps<typeof GrowText>, "onText" | "oneLine">) {
  return <GrowText {...field} oneLine onText={onValue} className={cn(growField, className)} />;
}
