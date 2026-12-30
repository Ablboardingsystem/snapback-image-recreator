// Supabase Edge Function: license-activate
// Customer-facing server-side license verification & activation endpoint.
// Required Edge Function secrets:
//   - SUPABASE_URL
//   - SUPABASE_ANON_KEY
//   - SUPABASE_SERVICE_ROLE_KEY
//   - LICENSE_SIGNING_SECRET

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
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

function buildCanonicalLicensePayload(params: {
  licenseKeyHash: string;
  registeredEmail: string;
  licenseType: string;
  expiresAt: string | null | undefined;
}): string {
  const email = params.registeredEmail.trim().toLowerCase();
  if (params.licenseType === "lifetime" || !params.expiresAt) {
    return `${params.licenseKeyHash}|${email}|${params.licenseType}|LIFETIME`;
  }
  const parsedExpiry = new Date(params.expiresAt);
  if (Number.isNaN(parsedExpiry.getTime())) {
    throw new Error("Invalid license expiration timestamp.");
  }
  return `${params.licenseKeyHash}|${email}|${params.licenseType}|${parsedExpiry.toISOString()}`;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a.trim().toLowerCase());
  const bBytes = enc.encode(b.trim().toLowerCase());
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i]! ^ bBytes[i]!;
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const signingSecret = Deno.env.get("LICENSE_SIGNING_SECRET") ?? "";

  if (!supabaseUrl || !anonKey || !serviceKey || !signingSecret) {
    return json(500, { error: "License server secrets are not configured." });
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

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const rawKey = String(body.license_key ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!rawKey) {
    return json(400, { error: "Please enter a valid license key." });
  }

  const adminClient = createClient(supabaseUrl, serviceKey);
  const userEmail = (userData.user.email ?? "").trim().toLowerCase();

  const { data: membership } = await adminClient
    .from("organization_members")
    .select("organization_id, role")
    .eq("user_id", userData.user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!membership?.organization_id) {
    return json(400, { error: "No organization account found for this user." });
  }

  const keyHash = await sha256Hex(rawKey);
  const { data: license } = await adminClient
    .from("licenses")
    .select("*")
    .eq("license_key_hash", keyHash)
    .maybeSingle();

  if (!license) {
    await adminClient.from("license_activations").insert({
      organization_id: membership.organization_id,
      attempted_email: userEmail,
      result: "invalid_key",
      error_message: "License key not found.",
    });
    return json(404, { error: "Invalid license key. Please verify the key and try again." });
  }

  // Verify HMAC signature against canonical payload.
  let canonicalPayload: string;
  try {
    canonicalPayload = buildCanonicalLicensePayload({
      licenseKeyHash: String(license.license_key_hash),
      registeredEmail: String(license.registered_email),
      licenseType: String(license.license_type),
      expiresAt: license.expires_at,
    });
  } catch {
    await adminClient.from("license_activations").insert({
      license_id: license.id,
      organization_id: membership.organization_id,
      attempted_email: userEmail,
      result: "invalid_key",
      error_message: "Invalid license expiration timestamp.",
    });
    return json(403, { error: "License key authenticity could not be verified." });
  }
  const expectedSig = await hmacSha256Hex(signingSecret, canonicalPayload);
  if (!timingSafeEqualHex(expectedSig, String(license.license_signature ?? ""))) {
    await adminClient.from("license_activations").insert({
      license_id: license.id,
      organization_id: membership.organization_id,
      attempted_email: userEmail,
      result: "invalid_key",
      error_message: "License signature mismatch.",
    });
    return json(403, { error: "License key authenticity could not be verified." });
  }

  if (license.status === "revoked") {
    await adminClient.from("license_activations").insert({
      license_id: license.id,
      organization_id: membership.organization_id,
      attempted_email: userEmail,
      result: "revoked",
      error_message: license.revoked_reason ?? "Revoked license.",
    });
    return json(403, { error: "This license key has been revoked. Please contact ABL Solutions." });
  }

  if (String(license.registered_email).trim().toLowerCase() !== userEmail) {
    await adminClient.from("license_activations").insert({
      license_id: license.id,
      organization_id: membership.organization_id,
      attempted_email: userEmail,
      result: "wrong_email",
      error_message: "Email does not match license registration.",
    });
    return json(403, { error: "This license key is registered to a different email address." });
  }

  if (license.organization_id && license.organization_id !== membership.organization_id) {
    await adminClient.from("license_activations").insert({
      license_id: license.id,
      organization_id: membership.organization_id,
      attempted_email: userEmail,
      result: "wrong_org",
      error_message: "License is bound to a different organization.",
    });
    return json(403, { error: "This license key is already activated for another boarding house account." });
  }

  const now = new Date();
  if (license.license_type === "one_year" && license.expires_at && new Date(license.expires_at) <= now) {
    await adminClient.from("licenses").update({ status: "expired", updated_at: now.toISOString() }).eq("id", license.id);
    await adminClient.from("license_activations").insert({
      license_id: license.id,
      organization_id: membership.organization_id,
      attempted_email: userEmail,
      result: "expired",
      error_message: "License expired.",
    });
    return json(403, { error: "This One-Year license key has expired. Please contact ABL Solutions for renewal." });
  }

  const activatedAt = license.activated_at ?? now.toISOString();
  const expiresAt =
    license.license_type === "lifetime"
      ? null
      : (license.expires_at ?? new Date(now.getTime() + 365 * 86_400_000).toISOString());

  await adminClient
    .from("licenses")
    .update({
      organization_id: membership.organization_id,
      activated_at: activatedAt,
      expires_at: expiresAt,
      status: "active",
      updated_at: now.toISOString(),
    })
    .eq("id", license.id);

  await adminClient
    .from("organizations")
    .update({
      active_license_id: license.id,
      trial_status: "converted",
      updated_at: now.toISOString(),
    })
    .eq("id", membership.organization_id);

  await adminClient.from("license_activations").insert({
    license_id: license.id,
    organization_id: membership.organization_id,
    attempted_email: userEmail,
    result: "success",
    metadata: { license_type: license.license_type },
  });

  await adminClient.from("license_audit_logs").insert({
    license_id: license.id,
    organization_id: membership.organization_id,
    actor_user_id: userData.user.id,
    action: "activated",
    details: { license_type: license.license_type, expires_at: expiresAt },
  });

  return json(200, {
    ok: true,
    license: {
      id: license.id,
      customer_name: license.customer_name,
      boarding_house_name: license.boarding_house_name,
      license_type: license.license_type,
      license_key_hint: license.license_key_hint,
      activated_at: activatedAt,
      expires_at: expiresAt,
      status: "active",
    },
  });
});
