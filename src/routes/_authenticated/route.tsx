import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import { profileQuery } from "@/lib/session";

// Every page under this layout needs the signed-in, email-verified owner.
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    const { data } = await supabase.auth.getUser();
    const user = data.user;
    if (!user) throw redirect({ to: "/auth" });
    if (!user.email_confirmed_at) {
      throw redirect({ to: "/verify-email", search: user.email ? { email: user.email } : {} });
    }
    const profile = await context.queryClient.ensureQueryData(profileQuery(user.id));
    return { user: { id: user.id, email: user.email ?? "" }, profile };
  },
  component: () => <Outlet />,
});
