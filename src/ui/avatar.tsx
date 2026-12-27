// Avatar, Portrait and Stamp: a person's face, or her initials until there is one (never a stand-in photo). Look: avatar.css.
import * as React from "react";
import { cn, initials, type MemberProfile } from "@/index";
import { Img } from "./photo";

/** The canvas's nine fields (its `field()`): each name keeps its own, so a list of initials tells people apart. */
const FIELDS = 9;
const fieldOf = (name: string) => [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % FIELDS;

/** Her round portrait over her initials on her name's colour field (an icon, or no name, on lime). Decorative: her name is beside it. `children` draw something else on the
 *  same disc (an icon). `sm` 30px, `md` 36px, `lg` 40px, `xl` 46px, `post` 52px (a feed post's), `2xl` 64px, `3xl` 72px. `stone` is the quiet mat of a long list. */
export function Avatar({ name, src, size = "lg", tone, className, children }: {
  name: string; src?: string | null; size?: "sm" | "md" | "lg" | "xl" | "post" | "2xl" | "3xl"; tone?: "stone"; className?: string; children?: React.ReactNode;
}) {
  return (
    <span aria-hidden className={cn("ui-avatar", `ui-avatar--${size}`, tone && `ui-avatar--${tone}`, className)} data-field={!tone && name ? fieldOf(name) : undefined}>
      {children ?? <>{initials(name)}<Img src={src} alt="" loading="lazy" /></>}
    </span>
  );
}

/** Her portrait as the directory crops it, 4:5, over her initials. Decorative, as Avatar is: the initials are drawn by CSS
 *  (`data-initials`), not text, so a button or link holding a portrait shows no words its name leaves out (WCAG 2.5.3). */
export function Portrait({ name, src, tone, className, children }: { name: string; src?: string | null; tone?: "stone"; className?: string; children?: React.ReactNode }) {
  return (
    <span aria-hidden className={cn("ui-portrait", tone && `ui-portrait--${tone}`, className)}>
      <span className="ui-portrait__initials" data-initials={initials(name)} /><Img src={src} alt="" loading="lazy" />{children}
    </span>
  );
}

/** A member as the canvas's directory card: her portrait with her number on it, her name, then her craft (else her role)
 *  and where, only what is set. A button that opens her card, named by her name as it shows on the card, never an
 *  aria-label over it, so the name she reads is the one a voice command or a screen reader uses (WCAG 2.5.3, axe
 *  label-content-name-mismatch); the line under it is its description. The portrait and its number are for the eye. */
export function Stamp({ member: m, className, ...rest }: { member: MemberProfile } & Omit<React.ComponentProps<"button">, "aria-label" | "aria-labelledby" | "aria-describedby" | "children">) {
  const n = m.catalogueNumber;
  const line = [m.specialty || m.role, m.area].filter(Boolean).join(" · ");
  const lineId = React.useId();
  return (
    <button {...rest} type="button" aria-describedby={line ? lineId : undefined} className={cn("ui-stamp", className)}>
      <Portrait name={m.name} src={m.image}>{n !== undefined && <b>nº {String(n).padStart(2, "0")}</b>}</Portrait>
      <span className="ui-stamp__foot"><strong>{m.name}</strong>{line && <small id={lineId} aria-hidden>{line}</small>}</span>
    </button>
  );
}
