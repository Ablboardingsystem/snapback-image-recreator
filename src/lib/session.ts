import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/** Whether the single owner account has been created yet. Safe to ask while signed out. */
export const ownerExistsQuery = queryOptions({
  queryKey: ["owner-exists"],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("owner_exists");
    if (error) throw error;
    return data;
  },
  staleTime: 30_000,
});

export const profileQuery = (userId: string) =>
  queryOptions({
    queryKey: ["profile", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, email, mobile, theme, created_at")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    staleTime: 5 * 60_000,
  });
