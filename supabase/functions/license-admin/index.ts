// Supabase Edge Function: license-admin
// Administrator-only license generation, listing, renewal, revocation & audit history.
// Required Edge Function secrets:
//   - SUPABASE_URL
//   - SUPABASE_ANON_KEY
//   - SUPABASE_SERVICE_ROLE_KEY
//   - LICENSE_SIGNING_SECRET (64+ char random secret; never expose in frontend/HTML)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function generateSecureGroup(length = 4): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return out;
}

function generateLicenseKey(licenseType: "one_year" | "lifetime"): string {
  const tag = licenseType === "lifetime" ? "LT" : "1Y";
  return `ABL-${tag}-${generateSecureGroup()}-${generateSecureGroup()}-${generateSecureGroup()}-${generateSecureGroup()}`;
}

function buildKeyHint(key: string): string {
  const parts = key.split("-");
  if (parts.length < 6) return "ABL-****";
  return `${parts[0]}-${parts[1]}-****-****-****-${parts[5]}`;
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const signingSecret = Deno.env.get("LICENSE_SIGNING_SECRET") ?? "";

  if (!supabaseUrl || !anonKey || !serviceKey || !signingSecret) {
    return json(500, { error: "License server secrets are not fully configured." });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json(401, { error: "Authentication required." });
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return json(401, { error: "Invalid or expired session." });
  }

  const adminClient = createClient(supabaseUrl, serviceKey);

  // Strict server-side platform admin verification.
  const { data: adminRow } = await adminClient
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();

  if (!adminRow) {
    return json(403, { error: "Forbidden: ABL platform administrator access required." });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "list");

  if (action === "list") {
    const search = String(body.search ?? "").trim().toLowerCase();
    const { data: licenses, error } = await adminClient
      .from("licenses")
      .select("id, organization_id, customer_name, registered_email, boarding_house_name, license_key_hint, license_type, issued_at, activated_at, expires_at, status, revoked_at, revoked_reason, created_at")
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) return json(500, { error: error.message });

    const filtered = search
      ? (licenses ?? []).filter((l) =>
          [l.customer_name, l.registered_email, l.boarding_house_name, l.license_key_hint, l.id]
            .some((v) => String(v ?? "").toLowerCase().includes(search)),
        )
      : (licenses ?? []);

    const { data: auditLogs } = await adminClient
      .from("license_audit_logs")
      .select("id, license_id, organization_id, action, details, created_at")
      .order("created_at", { ascending: false })
      .limit(100);

    return json(200, { licenses: filtered, audit_logs: auditLogs ?? [] });
  }

  if (action === "issue") {
    const customerName = String(body.customer_name ?? "").trim();
    const registeredEmail = String(body.registered_email ?? "").trim().toLowerCase();
    const boardingHouseName = String(body.boarding_house_name ?? "").trim();
    const licenseType = body.license_type === "lifetime" ? "lifetime" : body.license_type === "one_year" ? "one_year" : null;

    if (!customerName || !registeredEmail || !boardingHouseName || !licenseType) {
      return json(400, { error: "Customer name, registered email, boarding house name, and license type are required." });
    }

    const issuedAt = new Date();
    const expiresAt =
      licenseType === "lifetime"
        ? null
        : new Date(issuedAt.getTime() + 365 * 86_400_000).toISOString();

    const plaintextKey = generateLicenseKey(licenseType);
    const keyHash = await sha256Hex(plaintextKey);
    const keyHint = buildKeyHint(plaintextKey);
    const canonicalPayload = `${keyHash}|${registeredEmail}|${licenseType}|${expiresAt ?? "LIFETIME"}`;
    const signature = await hmacSha256Hex(signingSecret, canonicalPayload);

    // Optional binding if the customer's organization already exists.
    const { data: existingOrg } = await adminClient
      .from("organizations")
      .select("id")
      .ilike("owner_email", registeredEmail)
      .maybeSingle();

    const { data: created, error } = await adminClient
      .from("licenses")
      .insert({
        organization_id: existingOrg?.id ?? null,
        customer_name: customerName,
        registered_email: registeredEmail,
        boarding_house_name: boardingHouseName,
        license_key_hash: keyHash,
        license_key_hint: keyHint,
        license_signature: signature,
        license_type: licenseType,
        issued_at: issuedAt.toISOString(),
        expires_at: expiresAt,
        status: "issued",
        issued_by: userData.user.id,
      })
      .select("id, customer_name, registered_email, boarding_house_name, license_key_hint, license_type, issued_at, expires_at, status")
      .single();

    if (error) return json(500, { error: error.message });

    await adminClient.from("license_audit_logs").insert({
      license_id: created.id,
      organization_id: existingOrg?.id ?? null,
      actor_user_id: userData.user.id,
      action: "issued",
      details: {
        license_type: licenseType,
        registered_email: registeredEmail,
        license_key_hint: keyHint,
        expires_at: expiresAt,
      },
    });

    // Return plaintext license key ONCE at issuance so ABL admin can deliver it securely.
    return json(200, { license: created, license_key: plaintextKey });
  }

  if (action === "revoke") {
    const licenseId = String(body.license_id ?? "").trim();
    const reason = String(body.reason ?? "").trim() || "Revoked by ABL Solutions administrator";
    if (!licenseId) return json(400, { error: "license_id is required." });

    const { data: existing, error: fetchErr } = await adminClient
      .from("licenses")
      .select("id, organization_id, status")
      .eq("id", licenseId)
      .maybeSingle();
    if (fetchErr || !existing) return json(404, { error: "License not found." });

    const revokedAt = new Date().toISOString();
    const { data: updated, error: updErr } = await adminClient
      .from("licenses")
      .update({
        status: "revoked",
        revoked_at: revokedAt,
        revoked_reason: reason,
        updated_at: revokedAt,
      })
      .eq("id", licenseId)
      .select("id, status, revoked_at, revoked_reason")
      .single();
    if (updErr) return json(500, { error: updErr.message });

    await adminClient.from("license_audit_logs").insert({
      license_id: licenseId,
      organization_id: existing.organization_id,
      actor_user_id: userData.user.id,
      action: "revoked",
      details: { reason, previous_status: existing.status },
    });

    return json(200, { license: updated });
  }

  if (action === "contact_settings") {
    const { data: settings } = await adminClient
      .from("platform_settings")
      .select("*")
      .limit(1)
      .maybeSingle();
    return json(200, { settings });
  }

  if (action === "update_contact_settings") {
    const { data: current } = await adminClient
      .from("platform_settings")
      .select("id")
      .limit(1)
      .maybeSingle();
    if (!current) return json(404, { error: "Platform settings row not found." });

    const { data: updated, error } = await adminClient
      .from("platform_settings")
      .update({
        business_name: String(body.business_name ?? "ABL Solutions").trim(),
        support_email: String(body.support_email ?? "").trim(),
        support_phone: String(body.support_phone ?? "").trim(),
        support_facebook: String(body.support_facebook ?? "").trim(),
        support_website: String(body.support_website ?? "").trim(),
        support_instructions: String(body.support_instructions ?? "").trim(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", current.id)
      .select("*")
      .single();
    if (error) return json(500, { error: error.message });
    return json(200, { settings: updated });
  }

  return json(400, { error: `Unknown action: ${action}` });
});
