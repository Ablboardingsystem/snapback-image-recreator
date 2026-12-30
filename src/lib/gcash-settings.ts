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

export function buildGcashQrStoragePath(fileName: string, timestamp = Date.now()): string {
  const safeName = fileName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `qr/${timestamp}-${safeName || "gcash-qr.png"}`;
}

/**
 * Generates an authorized signed URL for a private `payment-qr-codes` object.
 * Never uses `getPublicUrl()`.
 */
export async function createGcashQrSignedUrl(
  qrPath: string | null | undefined,
  expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<string | null> {
  const trimmed = (qrPath ?? "").trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const { data, error } = await supabase.storage
    .from(GCASH_QR_BUCKET)
    .createSignedUrl(trimmed, expiresInSeconds);

  if (error) {
    throw new Error(error.message || "Unable to generate signed URL for GCash QR.");
  }
  return data?.signedUrl ?? null;
}

/**
 * Verifies the signed-in user has the `owner` role before mutating GCash QR files/settings.
 */
async function assertOwnerAuthorized(): Promise<void> {
  const { data: sessionData, error: sessErr } = await supabase.auth.getSession();
  if (sessErr || !sessionData.session?.user.id) {
    throw new Error("You must be signed in as the owner to manage GCash QR settings.");
  }
  const { data: isOwner, error: roleErr } = await supabase.rpc("has_role", {
    _user_id: sessionData.session.user.id,
    _role: "owner",
  });
  if (roleErr || !isOwner) {
    throw new Error("Only the boarding house owner can manage GCash QR settings.");
  }
}

/**
 * Uploads or replaces the GCash QR image in the private `payment-qr-codes` bucket.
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
  await assertOwnerAuthorized();

  const newPath = buildGcashQrStoragePath(params.file.name);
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

  const prev = (params.previousQrPath ?? "").trim();
  if (prev && prev !== newPath) {
    await supabase.storage.from(GCASH_QR_BUCKET).remove([prev]);
  }

  const signedUrl = await createGcashQrSignedUrl(newPath);
  return { path: newPath, signedUrl };
}

/**
 * Removes the configured GCash QR image: clears `system_settings.gcash_qr_path` first,
 * then deletes the object from the private `payment-qr-codes` bucket.
 */
export async function removeGcashQrImage(params: {
  settingsId: string | null;
  currentQrPath: string;
}): Promise<void> {
  await assertOwnerAuthorized();

  const trimmed = params.currentQrPath.trim();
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
