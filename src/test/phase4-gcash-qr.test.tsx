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
  buildGcashQrStoragePath,
  createGcashQrSignedUrl,
  gcashSettingsSchema,
  MAX_GCASH_QR_BYTES,
  removeGcashQrImage,
  uploadGcashQrImage,
  validateGcashQrFile,
} from "@/lib/gcash-settings";

describe("Phase 4: GCash QR Storage, Security & Signed URLs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: "owner-1" } } },
      error: null,
    });
    mockRpc.mockResolvedValue({ data: true, error: null });
    mockUpload.mockResolvedValue({ error: null });
    mockRemove.mockResolvedValue({ error: null });
    mockUpdateEq.mockResolvedValue({ error: null });
    mockCreateSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://example.supabase.co/storage/v1/object/sign/payment-qr-codes/qr/test.png?token=abc" },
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

  it("generates authorized signed URLs without using getPublicUrl", async () => {
    const url = await createGcashQrSignedUrl("qr/123-gcash.png", 1800);
    expect(mockCreateSignedUrl).toHaveBeenCalledWith("qr/123-gcash.png", 1800);
    expect(url).toContain("token=abc");
    expect(await createGcashQrSignedUrl("")).toBeNull();
  });

  it("uploads new QR, updates system_settings, and deletes previous QR only after DB update succeeds", async () => {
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
      previousQrPath: "qr/old-qr.png",
    });

    expect(callOrder).toEqual(["upload", "db_update", "delete_old"]);
    expect(mockRemove).toHaveBeenCalledWith(["qr/old-qr.png"]);
    expect(res.path).toMatch(/^qr\/\d+-new-qr\.png$/);
    expect(res.signedUrl).toContain("token=abc");
  });

  it("rolls back newly uploaded QR and preserves old QR if system_settings update fails", async () => {
    mockUpdateEq.mockResolvedValue({ error: new Error("DB failure") });

    const file = new File(["qr-bytes"], "new-qr.png", { type: "image/png" });
    await expect(
      uploadGcashQrImage({
        file,
        settingsId: "settings-1",
        previousQrPath: "qr/old-qr.png",
      }),
    ).rejects.toThrow("DB failure");

    expect(mockRemove).toHaveBeenCalledTimes(1);
    const removedPaths = mockRemove.mock.calls[0]?.[0] as string[];
    expect(removedPaths[0]).toMatch(/new-qr\.png$/);
    expect(removedPaths[0]).not.toBe("qr/old-qr.png");
  });

  it("rejects non-owner users from uploading or removing QR images", async () => {
    mockRpc.mockResolvedValue({ data: false, error: null });
    const file = new File(["qr-bytes"], "qr.png", { type: "image/png" });

    await expect(
      uploadGcashQrImage({ file, settingsId: "settings-1" }),
    ).rejects.toThrow(/Only the boarding house owner/i);

    await expect(
      removeGcashQrImage({ settingsId: "settings-1", currentQrPath: "qr/test.png" }),
    ).rejects.toThrow(/Only the boarding house owner/i);

    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("clears system_settings.gcash_qr_path and removes QR object on removeGcashQrImage", async () => {
    await removeGcashQrImage({
      settingsId: "settings-1",
      currentQrPath: "qr/test.png",
    });
    expect(mockUpdate).toHaveBeenCalledWith({ gcash_qr_path: "" });
    expect(mockRemove).toHaveBeenCalledWith(["qr/test.png"]);
  });

  it("validates GCash settings schema and safe storage path", () => {
    const path = buildGcashQrStoragePath("ABL GCash QR.jpg", 1700000000000);
    expect(path).toBe("qr/1700000000000-abl-gcash-qr.jpg");

    const ok = gcashSettingsSchema.safeParse({
      gcash_enabled: true,
      gcash_account_name: "ABL Boarding House",
      gcash_mobile_number: "0917 123 4567",
      gcash_qr_path: path,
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
