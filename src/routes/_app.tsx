import { Outlet, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { AppShell } from "@/components/app/app-shell";
import { LogoMark } from "@/components/app/logo";
import { supabase } from "@/integrations/supabase/client";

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

  if (checking || !userId) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-navy text-scene-foreground">
        <LogoMark className="size-12 animate-pulse" />
        <p className="text-sm text-scene-muted">Loading ABL Boarding House...</p>
      </div>
    );
  }

  return (
    <AppShell userId={userId}>
      <Outlet />
    </AppShell>
  );
}
