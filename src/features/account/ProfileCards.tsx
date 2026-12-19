import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { billingQuery } from "@/features/billing/queries";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import { pickerNames } from "@/features/neighborhoods/options";
import type { Profile } from "@/features/members/queries";
import { NAME_MAX } from "@/features/members/profile-name";
import { useRemoveLogo, useUploadLogo } from "@/features/members/mutations";
import {
  Counter, EditButton, FactCell, FieldError, FileButton, Img, Input, LineField, Section, Select, TextAnchor, Textarea, TextButton, TextLink, Toggle,
  type IconName,
} from "@/ui";
import { PROFILE_FORM, editButtonId, errorMessage, fieldId, type ProfileEditor } from "./helpers";
import { HelpMeWrite } from "@/features/lexicon-ai/HelpMeWrite";
import { MemberIdCard } from "./MemberIdCard";
import { helperStateQuery } from "@/features/lexicon-ai/queries";

type TextRow = {
  key: "full_name" | "role_title" | "business" | "specialty" | "website"; label: string; icon?: IconName; empty: string; max: number;
  placeholder?: string; type?: string; required?: boolean;
};
const WEBSITE: TextRow = { key: "website", label: "Website", icon: "globe", empty: "Optional", max: 200, placeholder: "e.g. https://yourstudio.com", type: "url" };
const CARD_ROWS: TextRow[] = [
  { key: "full_name", label: "Full name", empty: "Add your name", max: NAME_MAX, required: true },
  { key: "role_title", label: "Role", empty: "No role added", max: 80, placeholder: "e.g. Founder & Designer" },
  { key: "business", label: "Business", icon: "briefcase", empty: "No business added", max: 80 },
  { key: "specialty", label: "Specialty", icon: "utensils", empty: "No specialty added", max: 60, placeholder: "e.g. Food & hospitality" },
];

/**
 * Name, work, neighborhood, website and logo: how neighbors see her in the directory. An admin with no membership
 * (`adminOnly`) isn't in it, so the same facts are simply hers.
 */
export function DirectoryCard({ editor, userId, logoPath, logoUrl, hoodList, adminOnly = false }: {
  editor: ProfileEditor; userId: string; logoPath: string | null; logoUrl?: string; hoodList: Neighborhood[]; adminOnly?: boolean;
}) {
  const { card, set, add } = editor;
  const editing = editor.isEditing("directory");
  const text = (row: TextRow) => {
    const value = card[row.key];
    return (
      <FactCell
        key={row.key}
        label={row.label}
        htmlFor={editing ? fieldId(row.key) : undefined}
        icon={row.icon}
        empty={!editing && !value.trim()}
        add={!editing && !value.trim() && row.key !== "full_name" ? { field: row.label.toLowerCase(), onClick: () => add("directory", row.key) } : undefined}
      >
        {editing ? row.type ? (
          <WebsiteInput row={row} value={value} onValue={(next) => set({ [row.key]: next })} />
        ) : (
          <LineField
            id={fieldId(row.key)} form={PROFILE_FORM} name={row.key} value={value} maxLength={row.max} placeholder={row.placeholder}
            required={row.required} onValue={(next) => set({ [row.key]: next })}
          />
        ) : value.trim() || row.empty}
      </FactCell>
    );
  };
  const hood = card.neighborhood;
  // Active neighborhoods, plus hers if an admin has since deactivated it.
  const options = pickerNames(hoodList, hood ?? []);

  return (
    // Named for where it shows: the members-only directory. Nothing here is public. An old #public-card link lands
    // here too (LEGACY_ANCHORS in shell-nav.ts).
    <Section id="directory-card" title={adminOnly ? "Your details" : "Directory card"} subtitle={adminOnly ? "Your name, role, business and neighborhood go on what you post. The rest is for you and the other admins." : "How neighbors see you in the member directory"} action={<EditButton id={editButtonId("directory")} card={adminOnly ? "your details" : "directory card"} editing={editing} onClick={() => editor.toggle("directory")} />}>
      <dl className="air-form">
      {CARD_ROWS.map(text)}
      <FactCell
        label="Neighborhood" htmlFor={editing ? fieldId("neighborhood") : undefined} icon="map-pin" empty={!editing && !hood}
        add={!editing && !hood ? { field: "neighborhood", onClick: () => add("directory", "neighborhood") } : undefined}
      >
        {editing ? (
          <Select id={fieldId("neighborhood")} form={PROFILE_FORM} value={hood ?? ""} onValueChange={(next) => set({ neighborhood: next || null })}>
            <option value="">Choose your neighborhood</option>
            {options.map((x) => <option key={x}>{x}</option>)}
          </Select>
        ) : hood || "Not chosen yet"}
      </FactCell>
      {text(WEBSITE)}
      <LogoRow userId={userId} path={logoPath} url={logoUrl} business={card.business || card.full_name} />
      </dl>
    </Section>
  );
}

export const WEBSITE_ERROR = "Enter the full web address, starting with https:// or http://";
/** The database's rule for a website (0001_init.sql): blank, or http:// or https:// in any case. `type="url"` alone lets `https:example.com` by. */
const WEBSITE_PATTERN = "[Hh][Tt][Tt][Pp][Ss]?://.+";

/**
 * The website: checked as she leaves it, not only on Save, so the rule shows while she is still there (ACC-10). The
 * error stays until what she types is a web address again, and Save's own check (the browser's) still stands.
 */
function WebsiteInput({ row, value, onValue }: { row: TextRow; value: string; onValue: (next: string) => void }) {
  const [wrong, setWrong] = React.useState(false);
  const errorId = `${fieldId(row.key)}-error`;
  const check = (el: HTMLInputElement) => setWrong(!el.validity.valid && el.value.trim() !== "");
  return (
    <>
      <Input
        id={fieldId(row.key)} form={PROFILE_FORM} name={row.key} value={value} maxLength={row.max} placeholder={row.placeholder}
        type={row.type} pattern={WEBSITE_PATTERN} required={row.required} aria-invalid={wrong || undefined} aria-describedby={wrong ? errorId : undefined}
        onChange={(e) => { onValue(e.currentTarget.value); if (wrong) check(e.currentTarget); }}
        onBlur={(e) => check(e.currentTarget)} onInvalid={(e) => check(e.currentTarget)}
      />
      <FieldError id={errorId}>{wrong && WEBSITE_ERROR}</FieldError>
    </>
  );
}

/** Optional business logo, shown in her profile dialog; uploaded or removed on the spot, like the portrait. */
function LogoRow({ userId, path, url, business }: { userId: string; path: string | null; url?: string; business: string }) {
  const upload = useUploadLogo(userId);
  const remove = useRemoveLogo(userId);
  const failed = upload.isError ? upload.error : remove.isError ? remove.error : null;
  // Uploaded on the spot: the words turn while it goes, and the logo takes their place once it lands.
  const pick = (verb: string) => (
    <FileButton
      link="tool" label={verb} aria-label={`${verb} business logo`} accept="image/jpeg,image/png,image/webp" className="min-w-11 shrink-0 justify-center"
      busy={upload.isPending} busyLabel="Uploading…" onFiles={([file]) => upload.mutate(file)}
    />
  );
  return (
    <div className="air-cell air-cell--wide">
      <dt className="air-lbl">Business logo</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-2">
        {path ? (
          <>
            {url && <span className="air-logo"><Img src={url} alt={`${business} logo`} /></span>}
            <span className="ml-auto flex items-center gap-5 max-sm:gap-3">
              {pick("Replace")}
              <TextButton look="tool" disabled={remove.isPending || upload.isPending} aria-busy={remove.isPending || undefined} onClick={() => remove.mutate(path)}>
                {remove.isPending ? "Removing…" : "Remove"}<span className="sr-only"> logo</span>
              </TextButton>
            </span>
          </>
        ) : (
          <>
            <span className="flex-1 text-[13px] text-app-muted">Optional · JPG, PNG or WebP, up to 5 MB</span>
            {pick("Add")}
          </>
        )}
        <FieldError className="w-full">{failed && errorMessage(failed)}</FieldError>
      </dd>
    </div>
  );
}

/** Bio and who she'd like to meet: her words large, the ask beside them. Full width for an admin with no membership, who has no Membership card beside it. */
export function WordsCard({ editor, userId, adminOnly = false }: { editor: ProfileEditor; userId: string; adminOnly?: boolean }) {
  const { card, set } = editor;
  // "Help me write it" for her bio (SYE-94), only while the server says the helper is on for her.
  const helper = useQuery({ ...helperStateQuery(userId), retry: false }).data;
  const editing = editor.isEditing("words");
  return (
    <Section id="words" span={adminOnly ? undefined : 7} title="In your words" subtitle="Short and warm beats long and formal" action={<EditButton id={editButtonId("words")} card="in your words" editing={editing} onClick={() => editor.toggle("words")} />}>
      <div className="air-letter air-rule">
        <div className="min-w-0">
          {editing ? (
            <>
              <label htmlFor={fieldId("bio")} className="air-lbl">Bio</label>
              <Textarea id={fieldId("bio")} form={PROFILE_FORM} value={card.bio} maxLength={400} rows={5} aria-describedby="account-bio-count" onChange={(e) => set({ bio: e.currentTarget.value })} />
              <Counter id="account-bio-count" count={card.bio.length} max={400} className="mt-1.5 flex justify-end" />
              {helper && <HelpMeWrite prompt="bio" left={helper.left} current={card.bio} onUse={(bio) => set({ bio })} />}
            </>
          ) : (
            <>
              <span className="air-lbl">Bio</span>
              {card.bio.trim()
                ? <p className="air-ruled-serif">{card.bio.trim()}</p>
                : <EmptyWords field="bio" onAdd={() => editor.add("words", "bio")}>{adminOnly ? "No bio added." : "No bio added. Tell neighbors what you make, who you make it for, and what brought you to the collective."}</EmptyWords>}
            </>
          )}
        </div>
        <div className="air-to">
          {editing ? (
            <>
              <label htmlFor={fieldId("looking_for")} className="air-lbl">Looking to meet</label>
              <LineField id={fieldId("looking_for")} form={PROFILE_FORM} value={card.looking_for} maxLength={160} placeholder="e.g. Retail partners and fellow makers" className="sm:mt-2" onValue={(looking_for) => set({ looking_for })} />
            </>
          ) : (
            <>
              <span className="air-lbl">Looking to meet</span>
              {card.looking_for.trim()
                ? <p className="air-ruled">{card.looking_for.trim()}</p>
                : <EmptyWords field="looking to meet" onAdd={() => editor.add("words", "looking_for")}>{adminOnly ? "No one named yet." : "No one named yet. Who would you love an introduction to?"}</EmptyWords>}
            </>
          )}
        </div>
      </div>
    </Section>
  );
}

/** An empty bio or ask: a muted line with a trailing Add, like the Directory card's empty rows, never set like her words. */
function EmptyWords({ field, onAdd, children }: { field: string; onAdd: () => void; children: React.ReactNode }) {
  return (
    <div className="air-val air-val--empty air-val--words items-start">
      <p className="min-w-0 flex-1">{children}</p>
      <TextButton look="tool" className="shrink-0" onClick={onAdd}>Add<span className="sr-only"> {field}</span></TextButton>
    </div>
  );
}

/**
 * Her membership card (owner's design, 2026-12-18; `MemberIdCard`): status, member number and the day she joined, or
 * while she waits her application's date and Under review, all read-only, set by admins. It shows what is saved, not
 * her unsaved edits. Below it, the way to apply when she hasn't, and her billing. A declined account has no card.
 */
export function MembershipCard({ profile, applied, appliedAt, avatar }: { profile: Profile; applied: boolean; appliedAt?: string; avatar?: string }) {
  const approved = profile.status === "approved";
  // Membership payments (slice B5): her billing page, and step 5's link while a paid plan waits on a card.
  const billing = useQuery(billingQuery(profile.id)).data;
  if (profile.status === "declined") return null;
  return (
    <Section id="membership" span={5} title="Membership" subtitle="Your standing in the collective">
      <div className="air-rule pt-5">
        <MemberIdCard facts={{
          name: profile.full_name, avatar, profession: profile.role_title, neighborhood: profile.neighborhood ?? "",
          status: approved ? "approved" : "pending", applied,
          catalogueNumber: profile.catalogue_number, memberSince: profile.member_since, appliedAt,
        }} />
      </div>
      {(!approved && !applied) || billing?.enabled ? (
        <dl className="air-rule mt-5">
          {!approved && !applied && (
            <div className="air-mrow">
              <dt className="air-lbl">Status</dt>
              <dd>You haven’t applied yet. <TextLink to="/join">Start your application</TextLink></dd>
            </div>
          )}
          {billing?.enabled && (
            <div className="air-mrow">
              <dt className="air-lbl">Billing</dt>
              <dd className="flex flex-wrap gap-x-4 gap-y-6">
                {billing.payLink && <TextAnchor look="quiet" className="twc-hit" href={billing.payLink}>Finish your payment details</TextAnchor>}
                <TextLink look="quiet" className="twc-hit" to="/account/billing">Payments and membership</TextLink>
              </dd>
            </div>
          )}
        </dl>
      ) : null}
    </Section>
  );
}

/**
 * The directory switch; it marks the page unsaved like any other field. The subtitle says in one plain sentence who
 * can see her card with the switch as it stands. No public-website switch: the directory is members-only (owner
 * decision, 2026-11-24), so the stored `public_profile` flag publishes nothing and is no longer offered.
 */
export function VisibilityCard({ editor, profile }: { editor: ProfileEditor; profile: Profile }) {
  const { card, set } = editor;
  const listed = card.directory_visible;
  const approved = profile.status === "approved";
  const declined = profile.status === "declined";
  const audience = declined
    ? "Only you and the collective’s admins can see your card."
    : !approved
      ? "Saved now, used from the day you’re welcomed in."
      : listed
        ? "Only members of the collective can see your card."
        : "Only you and the collective’s admins can see your card.";
  return (
    // First after the head: turning this on is the step that makes her findable.
    <Section id="visibility" title="Visibility" subtitle={audience}>
      <div className="air-opts air-rule">
      <Toggle
        label="Show me in the member directory"
        description={declined
          ? "The directory is for members, so your card isn’t listed."
          : approved ? "Signed-in members can find you and your card." : "Once you’re a member, signed-in members can find you."}
        checked={listed}
        onCheckedChange={(on) => set({ directory_visible: on })}
      />
      </div>
    </Section>
  );
}
