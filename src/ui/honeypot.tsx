// Honeypot: the field people never see and bots fill. No look of its own.
/**
 * Off-screen, out of the tab order and out of the accessibility tree, so no person fills it; whatever a bot types travels
 * with the form under `name` and the server decides. Uncontrolled, so a form's `FormData` reads it.
 */
export function Honeypot({ name = "honeypot", id }: { name?: string; id?: string }) {
  return (
    <p aria-hidden="true" className="pointer-events-none absolute -left-[9999px] m-0 size-px overflow-hidden">
      <label>If you can see this, leave it empty <input id={id} name={name} type="text" tabIndex={-1} autoComplete="off" defaultValue="" /></label>
    </p>
  );
}
