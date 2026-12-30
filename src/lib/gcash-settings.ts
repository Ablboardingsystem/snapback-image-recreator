import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

export const GCASH_QR_BUCKET = "payment-qr-codes";
export const MAX_GCASH_QR_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_QR_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const DEFAULT_SIGNED_URL_TTL_SECONDS = 3600;

export interface GcashSettings {
  gcash_enabled: boolean;
  gcash_account_name: string;
  gcash_mobile_number: string;
  gcash_qr_path: string;
}

export const DEFAULT_GCASH_SETTINGS: GcashSettings = {
  gcash_enabled: false,
  gcash_account_name: "",
  gcash_mobile_number: "",
  gcash_qr_path: "",
};

export const gcashSettingsSchema = z.object({
  gcash_enabled: z.boolean(),
  gcash_account_name: z.string().trim().max(120, "Keep account name under 120 characters"),
  gcash_mobile_number: z
    .string()
    .trim()
    .max(25, "Keep mobile/account number under 25 characters")
    .regex(/^[0-9+\-\s()]*$/, "Use digits, spaces, + or -"),
  gcash_qr_path: z.string().trim().max(500),
});

export function validateGcashQrFile(file: { name: string; type: string; size: number }): void {
  if (!ALLOWED_QR_MIME_TYPES.includes(file.type as (typeof ALLOWED_QR_MIME_TYPES)[number])) {
    throw new Error("Please upload a PNG, JPG, or WEBP QR image.");
  }
  if (file.size <= 0) {
    throw new Error("The selected QR image file is empty.");
  }
  if (file.size > MAX_GCASH_QR_BYTES) {
    throw new Error("QR image must be 5 MB or smaller.");
  }
}

export function buildGcashQrStoragePath(
  fileName: string,
  timestamp = Date.now(),
  organizationId?: string,
): string {
  const safeName = fileName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const finalName = `${timestamp}-${safeName || "gcash-qr.png"}`;

  if (organizationId !== undefined) {
    const safeOrgId = organizationId.trim();
    if (!safeOrgId || safeOrgId.includes("/") || safeOrgId.includes("\\") || safeOrgId.includes("..")) {
      throw new Error("Invalid organization identifier for GCash QR storage path.");
    }
    return `${safeOrgId}/${finalName}`;
  }

  return `qr/${finalName}`;
}

export interface OrganizationStorageContext {
  userId: string;
  organizationId: string | null;
  isLegacyOwner: boolean;
}

function isMissingRpcError(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /could not find the function|does not exist|schema cache/i.test(error.message ?? "")
  );
}

/**
 * Returns true if the storage path is a legacy path without an organization UUID prefix
 * (either root-level `<filename>` or legacy `qr/<filename>`).
 */
export function isLegacyGcashQrPath(qrPath: string): boolean {
  const trimmed = qrPath.trim();
  if (!trimmed) return false;
  const slashIdx = trimmed.indexOf("/");
  if (slashIdx === -1) return true;
  return trimmed.slice(0, slashIdx) === "qr";
}

/**
 * Validates that a storage object path belongs to the authenticated user's organization,
 * or is a legacy root/`qr/` file accessible by the legacy owner account.
 */
export function assertGcashQrPathAllowed(
  qrPath: string,
  ctx: Pick<OrganizationStorageContext, "organizationId" | "isLegacyOwner">,
  action: "read" | "delete",
): void {
  const trimmed = qrPath.trim();
  if (!trimmed) return;
  if (trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.split("/").some((seg) => seg === "..")) {
    throw new Error("Invalid GCash QR storage path.");
  }

  // Legacy root-level or `qr/` path: allow only for legacy owner account.
  if (isLegacyGcashQrPath(trimmed)) {
    if (!ctx.isLegacyOwner) {
      throw new Error(
        action === "delete"
          ? "Access denied: you cannot delete a legacy GCash QR file belonging to another account."
          : "Access denied: you cannot view a legacy GCash QR file belonging to another account.",
      );
    }
    return;
  }

  const slashIdx = trimmed.indexOf("/");
  const pathOrgId = trimmed.slice(0, slashIdx);
  if (!ctx.organizationId || pathOrgId !== ctx.organizationId) {
    throw new Error(
      action === "delete"
        ? "Access denied: this GCash QR file belongs to another organization."
        : "Access denied: you cannot view a GCash QR file belonging to another organization.",
    );
  }
}

type LooseRpcClient = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;
};

async function resolveAuthenticatedOrgContext(): Promise<OrganizationStorageContext> {
  const { data: sessionData, error: sessErr } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (sessErr || !userId) {
    throw new Error("You must be signed in as the owner to manage GCash QR settings.");
  }

  const client = supabase as unknown as LooseRpcClient;

  let organizationId: string | null = null;
  let isLegacyOwner = false;

  const orgRes = await client.rpc("current_organization_id");
  if (!orgRes.error && typeof orgRes.data === "string" && orgRes.data.trim()) {
    organizationId = orgRes.data.trim();
  } else if (orgRes.error && !isMissingRpcError(orgRes.error)) {
    throw new Error(orgRes.error.message || "Unable to verify your organization.");
  }

  const accessRes = await client.rpc("get_access_status");
  if (!accessRes.error && accessRes.data && typeof accessRes.data === "object") {
    const state = (accessRes.data as { state?: unknown }).state;
    isLegacyOwner = state === "legacy_owner";
  } else if (isMissingRpcError(orgRes.error)) {
    // Pre-Phase-6 database compatibility fallback.
    isLegacyOwner = true;
  }

  return { userId, organizationId, isLegacyOwner };
}

/**
 * Generates an authorized signed URL for a private `payment-qr-codes` object.
 * Never uses `getPublicUrl()`.
 * Enforces organization-scoped path access (preserving legacy root/`qr/` compatibility for the legacy owner).
 */
export async function createGcashQrSignedUrl(
  qrPath: string | null | undefined,
  expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<string | null> {
  const trimmed = (qrPath ?? "").trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  // Validate path ownership against the authenticated user's trusted organization context.
  const ctx = await resolveAuthenticatedOrgContext();
  assertGcashQrPathAllowed(trimmed, ctx, "read");

  const { data, error } = await supabase.storage
    .from(GCASH_QR_BUCKET)
    .createSignedUrl(trimmed, expiresInSeconds);

  if (error) {
    throw new Error(error.message || "Unable to generate signed URL for GCash QR.");
  }
  return data?.signedUrl ?? null;
}

/**
 * Verifies the signed-in user has the `owner` role before mutating GCash QR files/settings
 * and returns their trusted server-side organization context.
 */
async function assertOwnerAuthorized(): Promise<OrganizationStorageContext> {
  const ctx = await resolveAuthenticatedOrgContext();
  const { data: isOwner, error: roleErr } = await supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "owner",
  });
  if (roleErr || !isOwner) {
    throw new Error("Only the boarding house owner can manage GCash QR settings.");
  }
  return ctx;
}

/**
 * Uploads or replaces the GCash QR image in the private `payment-qr-codes` bucket.
 * Always writes to `${authenticatedOrganizationId}/${filename}`.
 * Strict order:
 *   1. Upload new image.
 *   2. Update `system_settings.gcash_qr_path`.
 *   3. Delete previous image only after DB update succeeds (rolling back new upload on DB failure).
 */
export async function uploadGcashQrImage(params: {
  file: File;
  settingsId: string | null;
  previousQrPath?: string | null;
}): Promise<{ path: string; signedUrl: string | null }> {
  validateGcashQrFile(params.file);
  const ctx = await assertOwnerAuthorized();

  if (!ctx.organizationId) {
    throw new Error("Unable to determine your organization for GCash QR upload.");
  }

  const prev = (params.previousQrPath ?? "").trim();
  if (prev) {
    assertGcashQrPathAllowed(prev, ctx, "delete");
  }

  const newPath = buildGcashQrStoragePath(params.file.name, Date.now(), ctx.organizationId);
  const { error: uploadErr } = await supabase.storage
    .from(GCASH_QR_BUCKET)
    .upload(newPath, params.file, {
      upsert: false,
      contentType: params.file.type,
    });
  if (uploadErr) {
    throw new Error(uploadErr.message || "Failed to upload GCash QR image.");
  }

  try {
    if (params.settingsId) {
      const { error: dbErr } = await supabase
        .from("system_settings")
        .update({ gcash_qr_path: newPath } as Record<string, unknown> as never)
        .eq("id", params.settingsId);
      if (dbErr) throw dbErr;
    } else {
      const { error: insErr } = await supabase
        .from("system_settings")
        .insert({ gcash_qr_path: newPath } as Record<string, unknown> as never);
      if (insErr) throw insErr;
    }
  } catch (err) {
    // Roll back newly uploaded file to prevent orphaned objects
    await supabase.storage.from(GCASH_QR_BUCKET).remove([newPath]);
    throw err instanceof Error ? err : new Error("Failed to save GCash QR path.");
  }

  if (prev && prev !== newPath) {
    await supabase.storage.from(GCASH_QR_BUCKET).remove([prev]);
  }

  const signedUrl = await createGcashQrSignedUrl(newPath);
  return { path: newPath, signedUrl };
}

/**
 * Removes the configured GCash QR image: validates org ownership, clears
 * `system_settings.gcash_qr_path` first, then deletes the object from the private
 * `payment-qr-codes` bucket.
 */
export async function removeGcashQrImage(params: {
  settingsId: string | null;
  currentQrPath: string;
}): Promise<void> {
  const ctx = await assertOwnerAuthorized();

  const trimmed = params.currentQrPath.trim();
  if (trimmed) {
    assertGcashQrPathAllowed(trimmed, ctx, "delete");
  }

  if (params.settingsId) {
    const { error: dbErr } = await supabase
      .from("system_settings")
      .update({ gcash_qr_path: "" } as Record<string, unknown> as never)
      .eq("id", params.settingsId);
    if (dbErr) throw dbErr;
  }

  if (trimmed) {
    const { error: remErr } = await supabase.storage.from(GCASH_QR_BUCKET).remove([trimmed]);
    if (remErr) {
      throw new Error(remErr.message || "Failed to delete GCash QR image from storage.");
    }
  }
}

export async function saveGcashSettings(params: {
  settingsId: string | null;
  settings: GcashSettings;
}): Promise<string | null> {
  const parsed = gcashSettingsSchema.safeParse(params.settings);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid GCash settings.");
  }
  await assertOwnerAuthorized();

  if (params.settingsId) {
    const { error } = await supabase
      .from("system_settings")
      .update(parsed.data as Record<string, unknown> as never)
      .eq("id", params.settingsId);
    if (error) throw error;
    return params.settingsId;
  }

  const { data, error } = await supabase
    .from("system_settings")
    .insert(parsed.data as Record<string, unknown> as never)
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}
