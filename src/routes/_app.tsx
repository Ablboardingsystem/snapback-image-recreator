import { useQuery } from "@tanstack/react-query";
import { Outlet, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { AppShell } from "@/components/app/app-shell";
import { LicenseActivationScreen } from "@/components/app/license-activation-screen";
import { LogoMark } from "@/components/app/logo";
import { supabase } from "@/integrations/supabase/client";
import type { AccessStatus } from "@/lib/licensing";
import { ensureOwnerOrganization, fetchAccessStatus } from "@/lib/licensing-service";

export const Route = createFileRoute("/_app")({
  component: ProtectedAppLayout,
});

function ProtectedAppLayout() {
  const navigate = useNavigate();
  const [userId, setUserId] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      if (!data.session) {
        setChecking(false);
        void navigate({ to: "/auth", replace: true });
        return;
      }
      if (!data.session.user.email_confirmed_at) {
        const unverifiedEmail = data.session.user.email;
        await supabase.auth.signOut();
        if (!active) return;
        setChecking(false);
        void navigate({
          to: "/verify-email",
          ...(unverifiedEmail ? { search: { email: unverifiedEmail } } : {}),
          replace: true,
        });
        return;
      }
      setUserId(data.session.user.id);
      setChecking(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (!session) {
        setUserId(null);
        void navigate({ to: "/auth", replace: true });
      } else if (!session.user.email_confirmed_at) {
        setUserId(null);
        void navigate({
          to: "/verify-email",
          ...(session.user.email ? { search: { email: session.user.email } } : {}),
          replace: true,
        });
      } else {
        setUserId(session.user.id);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [navigate]);

  const accessQuery = useQuery<AccessStatus>({
    queryKey: ["access-status"],
    enabled: Boolean(userId),
    staleTime: 60_000,
    queryFn: async () => {
      const current = await fetchAccessStatus();
      if (current.state === "no_organization") {
        const provisioned = await ensureOwnerOrganization();
        if (provisioned) return provisioned;
      }
      return current;
    },
  });

  if (checking || !userId || (accessQuery.isLoading && !accessQuery.data)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-navy text-scene-foreground">
        <LogoMark className="size-12 animate-pulse" />
        <p className="text-sm text-scene-muted">Loading ABL Boarding House...</p>
      </div>
    );
  }

  if (accessQuery.data && !accessQuery.data.allowed) {
    return <LicenseActivationScreen access={accessQuery.data} />;
  }

  return (
    <AppShell userId={userId}>
      <Outlet />
    </AppShell>
  );
}
