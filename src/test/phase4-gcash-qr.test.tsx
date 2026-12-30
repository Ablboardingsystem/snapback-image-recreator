import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetSession,
  mockRpc,
  mockUpload,
  mockRemove,
  mockCreateSignedUrl,
  mockUpdateEq,
  mockUpdate,
} = vi.hoisted(() => {
  const mockUpdateEq = vi.fn().mockResolvedValue({ error: null });
  const mockUpdate = vi.fn(() => ({ eq: mockUpdateEq }));
  return {
    mockGetSession: vi.fn(),
    mockRpc: vi.fn(),
    mockUpload: vi.fn(),
    mockRemove: vi.fn(),
    mockCreateSignedUrl: vi.fn(),
    mockUpdateEq,
    mockUpdate,
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
    },
    rpc: mockRpc,
    from: vi.fn(() => ({
      update: mockUpdate,
    })),
    storage: {
      from: vi.fn(() => ({
        upload: mockUpload,
        remove: mockRemove,
        createSignedUrl: mockCreateSignedUrl,
      })),
    },
  },
}));

import {
  assertGcashQrPathAllowed,
  buildGcashQrStoragePath,
  createGcashQrSignedUrl,
  gcashSettingsSchema,
  isLegacyGcashQrPath,
  MAX_GCASH_QR_BYTES,
  removeGcashQrImage,
  uploadGcashQrImage,
  validateGcashQrFile,
} from "@/lib/gcash-settings";

const ORG_A = "org-aaaa-1111";
const ORG_B = "org-bbbb-2222";

describe("Phase 4 & 6: GCash QR Multi-Tenant Storage, Security & Signed URLs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: "owner-1" } } },
      error: null,
    });
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === "current_organization_id") return { data: ORG_A, error: null };
      if (fn === "get_access_status") return { data: { state: "trial_active" }, error: null };
      if (fn === "has_role") return { data: true, error: null };
      return { data: null, error: null };
    });
    mockUpload.mockResolvedValue({ error: null });
    mockRemove.mockResolvedValue({ error: null });
    mockUpdateEq.mockResolvedValue({ error: null });
    mockCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl: `https://example.supabase.co/storage/v1/object/sign/payment-qr-codes/${ORG_A}/test.png?token=abc`,
      },
      error: null,
    });
  });

  it("validates PNG/JPG/WEBP and rejects invalid types or >5MB files", () => {
    expect(() =>
      validateGcashQrFile({ name: "qr.png", type: "image/png", size: 2048 }),
    ).not.toThrow();
    expect(() =>
      validateGcashQrFile({ name: "qr.webp", type: "image/webp", size: 2048 }),
    ).not.toThrow();
    expect(() =>
      validateGcashQrFile({ name: "bad.gif", type: "image/gif", size: 2048 }),
    ).toThrow(/PNG, JPG, or WEBP/i);
    expect(() =>
      validateGcashQrFile({ name: "huge.png", type: "image/png", size: MAX_GCASH_QR_BYTES + 1 }),
    ).toThrow(/5 MB or smaller/i);
  });

  it("generates authorized signed URLs for org-scoped paths without using getPublicUrl", async () => {
    const url = await createGcashQrSignedUrl(`${ORG_A}/123-gcash.png`, 1800);
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(`${ORG_A}/123-gcash.png`, 1800);
    expect(url).toContain("token=abc");
    expect(await createGcashQrSignedUrl("")).toBeNull();
  });

  it("uploads new QR to ${orgId}/${filename}, updates system_settings, and deletes previous org QR only after DB update succeeds", async () => {
    const callOrder: string[] = [];
    mockUpload.mockImplementation(async () => {
      callOrder.push("upload");
      return { error: null };
    });
    mockUpdateEq.mockImplementation(async () => {
      callOrder.push("db_update");
      return { error: null };
    });
    mockRemove.mockImplementation(async () => {
      callOrder.push("delete_old");
      return { error: null };
    });

    const file = new File(["qr-bytes"], "new-qr.png", { type: "image/png" });
    const res = await uploadGcashQrImage({
      file,
      settingsId: "settings-1",
      previousQrPath: `${ORG_A}/old-qr.png`,
    });

    expect(callOrder).toEqual(["upload", "db_update", "delete_old"]);
    expect(mockRemove).toHaveBeenCalledWith([`${ORG_A}/old-qr.png`]);
    expect(res.path).toMatch(new RegExp(`^${ORG_A}/\\d+-new-qr\\.png$`));
    expect(res.signedUrl).toContain("token=abc");
  });

  it("rolls back newly uploaded QR and preserves old QR if system_settings update fails", async () => {
    mockUpdateEq.mockResolvedValue({ error: new Error("DB failure") });

    const file = new File(["qr-bytes"], "new-qr.png", { type: "image/png" });
    await expect(
      uploadGcashQrImage({
        file,
        settingsId: "settings-1",
        previousQrPath: `${ORG_A}/old-qr.png`,
      }),
    ).rejects.toThrow("DB failure");

    expect(mockRemove).toHaveBeenCalledTimes(1);
    const removedPaths = mockRemove.mock.calls[0]?.[0] as string[];
    expect(removedPaths[0]).toMatch(new RegExp(`^${ORG_A}/\\d+-new-qr\\.png$`));
    expect(removedPaths[0]).not.toBe(`${ORG_A}/old-qr.png`);
  });

  it("rejects non-owner users from uploading or removing QR images", async () => {
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === "current_organization_id") return { data: ORG_A, error: null };
      if (fn === "get_access_status") return { data: { state: "trial_active" }, error: null };
      if (fn === "has_role") return { data: false, error: null };
      return { data: null, error: null };
    });
    const file = new File(["qr-bytes"], "qr.png", { type: "image/png" });

    await expect(
      uploadGcashQrImage({ file, settingsId: "settings-1" }),
    ).rejects.toThrow(/Only the boarding house owner/i);

    await expect(
      removeGcashQrImage({ settingsId: "settings-1", currentQrPath: `${ORG_A}/test.png` }),
    ).rejects.toThrow(/Only the boarding house owner/i);

    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("blocks Organization A from reading, replacing, or deleting Organization B's QR file", async () => {
    const file = new File(["qr-bytes"], "new.png", { type: "image/png" });

    await expect(createGcashQrSignedUrl(`${ORG_B}/their-qr.png`)).rejects.toThrow(/another organization/i);
    await expect(
      uploadGcashQrImage({ file, settingsId: "settings-1", previousQrPath: `${ORG_B}/their-qr.png` }),
    ).rejects.toThrow(/another organization/i);
    await expect(
      removeGcashQrImage({ settingsId: "settings-1", currentQrPath: `${ORG_B}/their-qr.png` }),
    ).rejects.toThrow(/another organization/i);

    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("preserves legacy root-level and qr/ path access for the legacy Owner only", async () => {
    expect(isLegacyGcashQrPath("gcash-root.png")).toBe(true);
    expect(isLegacyGcashQrPath("qr/123-gcash.png")).toBe(true);
    expect(isLegacyGcashQrPath(`${ORG_A}/123-gcash.png`)).toBe(false);

    // Non-legacy org A is blocked from legacy files
    await expect(createGcashQrSignedUrl("gcash-root.png")).rejects.toThrow(/legacy GCash QR/i);
    await expect(createGcashQrSignedUrl("qr/123-gcash.png")).rejects.toThrow(/legacy GCash QR/i);
    await expect(
      removeGcashQrImage({ settingsId: "settings-1", currentQrPath: "gcash-root.png" }),
    ).rejects.toThrow(/legacy GCash QR/i);

    // Legacy owner is allowed to read and remove legacy root / qr/ files
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === "current_organization_id") return { data: ORG_A, error: null };
      if (fn === "get_access_status") return { data: { state: "legacy_owner" }, error: null };
      if (fn === "has_role") return { data: true, error: null };
      return { data: null, error: null };
    });

    await expect(createGcashQrSignedUrl("gcash-root.png")).resolves.toContain("token=abc");
    await expect(createGcashQrSignedUrl("qr/123-gcash.png")).resolves.toContain("token=abc");
    await expect(
      removeGcashQrImage({ settingsId: "settings-1", currentQrPath: "gcash-root.png" }),
    ).resolves.toBeUndefined();
    expect(mockRemove).toHaveBeenCalledWith(["gcash-root.png"]);
  });

  it("rejects path traversal and missing organizationId on upload", async () => {
    expect(() =>
      assertGcashQrPathAllowed(`${ORG_A}/../${ORG_B}/evil.png`, { organizationId: ORG_A, isLegacyOwner: false }, "read"),
    ).toThrow(/Invalid GCash QR storage path/i);
    expect(() => buildGcashQrStoragePath("qr.png", 1700000000000, "../evil")).toThrow(/Invalid organization/i);

    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === "current_organization_id") return { data: null, error: null };
      if (fn === "get_access_status") return { data: { state: "no_organization" }, error: null };
      if (fn === "has_role") return { data: true, error: null };
      return { data: null, error: null };
    });

    const file = new File(["qr-bytes"], "qr.png", { type: "image/png" });
    await expect(uploadGcashQrImage({ file, settingsId: "settings-1" })).rejects.toThrow(/Unable to determine your organization/i);
  });

  it("clears system_settings.gcash_qr_path and removes org-scoped QR object on removeGcashQrImage", async () => {
    await removeGcashQrImage({
      settingsId: "settings-1",
      currentQrPath: `${ORG_A}/test.png`,
    });
    expect(mockUpdate).toHaveBeenCalledWith({ gcash_qr_path: "" });
    expect(mockRemove).toHaveBeenCalledWith([`${ORG_A}/test.png`]);
  });

  it("validates GCash settings schema and org-scoped/legacy storage paths", () => {
    const orgPath = buildGcashQrStoragePath("ABL GCash QR.jpg", 1700000000000, ORG_A);
    expect(orgPath).toBe(`${ORG_A}/1700000000000-abl-gcash-qr.jpg`);

    const legacyPath = buildGcashQrStoragePath("ABL GCash QR.jpg", 1700000000000);
    expect(legacyPath).toBe("qr/1700000000000-abl-gcash-qr.jpg");

    const ok = gcashSettingsSchema.safeParse({
      gcash_enabled: true,
      gcash_account_name: "ABL Boarding House",
      gcash_mobile_number: "0917 123 4567",
      gcash_qr_path: orgPath,
    });
    expect(ok.success).toBe(true);

    const badMobile = gcashSettingsSchema.safeParse({
      gcash_enabled: true,
      gcash_account_name: "ABL",
      gcash_mobile_number: "invalid@mobile!",
      gcash_qr_path: "",
    });
    expect(badMobile.success).toBe(false);
  });
});
