// /admin: an admin's one page (owner's request, 2026-12-21). Who she is, then the whole club: what waits on a decision
// first, then the week, the community, the club itself, what runs on its own, what the admins did last, and a way to every
// page. Then her own profile and settings. Each part is a file of its own and reads its own data, so one that can't load
// never takes the rest of the page with it.
import { Club } from "./Club";
import { Community } from "./Community";
import { Everything } from "./Everything";
import { Lately } from "./Lately";
import { Running } from "./Running";
import { Start } from "./Start";
import { Waiting } from "./Waiting";
import { Week } from "./Week";
import { Hello, YourProfile, type Me } from "./You";

/** `me`: who is signed in. Without her (the workbench) it is the club alone. */
export function AdminHome({ me }: { me?: Me }) {
  return (
    <div className="ah">
      {me && <Hello me={me} />}
      <Start />
      <Waiting />
      <div className="ah-pair"><Week /><Community /></div>
      <Club />
      <div className="ah-pair"><Running /><Lately /></div>
      <Everything />
      {me && <YourProfile me={me} />}
    </div>
  );
}
