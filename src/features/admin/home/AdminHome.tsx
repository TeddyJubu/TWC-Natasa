// /admin: the whole club on one page. What waits on a decision first, then the week, the community, the club itself,
// what runs on its own, what the admins did last, and a way to every page. Each part is a file of its own and reads
// its own data, so one that can't load never takes the rest of the page with it.
import { Club } from "./Club";
import { Community } from "./Community";
import { Everything } from "./Everything";
import { Lately } from "./Lately";
import { Running } from "./Running";
import { Start } from "./Start";
import { Waiting } from "./Waiting";
import { Week } from "./Week";

export function AdminHome() {
  return (
    <div className="ah">
      <Start />
      <Waiting />
      <div className="ah-pair"><Week /><Community /></div>
      <Club />
      <div className="ah-pair"><Running /><Lately /></div>
      <Everything />
    </div>
  );
}
