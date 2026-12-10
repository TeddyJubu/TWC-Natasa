import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";

const NEXT_STEP = /(Become a Member\.|Upgrade to Business\.)$/;

/**
 * A locked feature's line as `lockedWording` words it, with its closing step ("Become a Member." or "Upgrade to
 * Business.") a link to /membership, where the plans are (TWCN-21; the Captain's ruling, 2026-12-10).
 */
export function LockedWording({ text }: { text: string }) {
  const step = NEXT_STEP.exec(text);
  if (!step) return <>{text}</>;
  return (
    <>
      {text.slice(0, step.index)}
      <Link to="/membership" className={cn("rounded-sm font-semibold underline decoration-1 underline-offset-4 hover:decoration-2", ring)}>{step[1]}</Link>
    </>
  );
}
