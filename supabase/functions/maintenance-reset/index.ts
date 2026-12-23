import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const RESET_CONFIRMATION_PHRASE = "DELETE ALL RECORDS";

// Strict child-to-parent allowlist preserving auth.users, profiles, user_roles, and system_settings.
const RESET_TABLE_ALLOWLIST = [
  "receipts",
  "payments",
  "billing_items",
  "billing_records",
  "meter_readings",
  "electricity_meters",
  "room_assignments",
  "renters",
  "rooms",
  "utility_rates",
  "notification_logs",
  "audit_logs",
] as const;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceKey) {
    return json(500, { error: "Missing Supabase server credentials" });
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json(401, { error: "Unauthorized" });

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) return json(401, { error: "Invalid token" });

  const { data: isOwner } = await admin.rpc("has_role", {
    _user_id: userData.user.id,
    _role: "owner",
  });
  if (!isOwner) return json(403, { error: "Owner access required" });

  const body = (await req.json().catch(() => ({}))) as { confirmation?: unknown };
  if (body.confirmation !== RESET_CONFIRMATION_PHRASE) {
    return json(400, { error: `Type ${RESET_CONFIRMATION_PHRASE} exactly to continue.` });
  }

  let deletedRecords = 0;
  const perTable: Record<string, number> = {};

  for (const table of RESET_TABLE_ALLOWLIST) {
    const { count, error: countErr } = await admin
      .from(table)
      .select("id", { count: "exact", head: true });
    if (countErr) {
      return json(500, { error: `Failed to inspect ${table}: ${countErr.message}` });
    }
    const tableCount = count ?? 0;
    perTable[table] = tableCount;
    if (tableCount === 0) continue;

    // Explicit WHERE clause (id IS NOT NULL) satisfies pg-safeupdate.
    const { error: delErr } = await admin.from(table).delete().not("id", "is", null);
    if (delErr) {
      return json(500, { error: `Failed deleting ${table}: ${delErr.message}` });
    }
    deletedRecords += tableCount;
  }

  await admin.from("audit_logs").insert({
    action: "maintenance_reset_all_records",
    entity_type: "maintenance",
    user_id: userData.user.id,
    new_data: {
      deleted_records: deletedRecords,
      per_table: perTable,
      status: "success",
    },
  });

  return json(200, {
    ok: true,
    deleted_records: deletedRecords,
    per_table: perTable,
  });
});
