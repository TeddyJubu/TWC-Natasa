// The 404 for someone signed in (UX audit GLB-02): the status page's words inside the member frame (AirShell), filled in
// from her own session and profile as a member's page is (src/routes/members_.$slug.tsx), so a mistyped address keeps
// her header, her account menu and the member footer. Loaded only when she is signed in (StatusPages.tsx).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "./AppLayout";
import { StatusSection } from "./StatusPages";
import { AirShell } from "@/features/account/AirShell";
import { sessionFn } from "@/features/auth/fns";
import { profileQuery, viewerQuery } from "@/features/members/queries";

export default function MemberNotFound({ script, title, intro, children }: { script: string; title: string; intro: string; children: React.ReactNode }) {
  const me = useQuery({ queryKey: ["session"], queryFn: () => sessionFn(), retry: false }).data;
  const own = useQuery({ ...profileQuery(me?.id ?? ""), ...(me?.id ? {} : { enabled: false }) }).data;
  const viewer = useQuery(viewerQuery).data;
  return (
    <AppPage trail={false}>
      {/* "/members": a page no nav link names, so none is marked as where she is. */}
      <AirShell
        page="/members" admin={viewer?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || me?.name || me?.email || ""}
        avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <StatusSection script={script} title={title} intro={intro}>{children}</StatusSection>
        </main>
      </AirShell>
    </AppPage>
  );
}
