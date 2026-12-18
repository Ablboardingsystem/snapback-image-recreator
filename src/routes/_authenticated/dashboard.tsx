import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { LogoMark } from "@/components/app/logo";
import { PullCord } from "@/components/pull-cord/pull-cord";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatManilaDate, greetingFor } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard | ABL Boarding House" },
      { name: "description", content: "Overview of ABL Boarding House." },
      { property: "og:title", content: "Dashboard | ABL Boarding House" },
      { property: "og:description", content: "Overview of ABL Boarding House." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const { user, profile } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const now = new Date();

  async function logout() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    void navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="flex items-center justify-between gap-4 border-b bg-card px-5 py-3">
        <div className="flex items-center gap-3">
          <LogoMark />
          <p className="text-sm font-bold tracking-[0.14em]">ABL BOARDING HOUSE</p>
        </div>
        <div className="flex items-center gap-3">
          <PullCord className="-my-3" />
          <Button variant="outline" onClick={logout}>
            Log out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-12">
        <p className="text-sm text-muted-foreground">{formatManilaDate(now)}</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">
          {greetingFor(now)}, {profile?.full_name || user.email}
        </h1>
        <div className="mt-8 rounded-2xl border bg-card p-6 shadow-card">
          <h2 className="font-semibold">The dashboard is still being built</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Sign-in is working. The sidebar, dashboard figures, Rooms and Settings are the next parts of Phase 1.
          </p>
        </div>
      </main>
    </div>
  );
}
