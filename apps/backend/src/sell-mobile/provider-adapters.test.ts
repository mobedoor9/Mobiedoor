import { PassThrough } from "node:stream";
import { v2 as cloudinary, type UploadApiOptions, type UploadApiResponse, type UploadResponseCallback } from "cloudinary";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudinarySellMobileEvidenceStorageProvider } from "./provider-adapters.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CloudinarySellMobileEvidenceStorageProvider", () => {
  it("uploads authenticated evidence and returns a short-lived authenticated download URL", async () => {
    const uploadStream = vi.spyOn(cloudinary.uploader, "upload_stream").mockImplementation((
      options?: UploadApiOptions | UploadResponseCallback,
      callback?: UploadResponseCallback,
    ) => {
      const responseCallback = typeof options === "function" ? options : callback;
      queueMicrotask(() => responseCallback?.(undefined, {
        public_id: "mobiedoor/sell-mobile-evidence/request-1/screen-evidence",
        format: "png",
      } as UploadApiResponse));
      return new PassThrough();
    });
    const provider = new CloudinarySellMobileEvidenceStorageProvider("test-cloud", "test-key", "test-secret");
    const stored = await provider.upload({
      requestId: "request-1",
      kind: "SCREEN",
      fileName: "screen.png",
      contentType: "image/png",
      bytes: Buffer.from("image"),
    });

    expect(uploadStream.mock.calls[0]?.[0]).toMatchObject({
      resource_type: "image",
      type: "authenticated",
      access_mode: "authenticated",
      folder: "mobiedoor/sell-mobile-evidence",
      overwrite: false,
    });
    expect(stored.storageKey).toBe(
      "mobiedoor/sell-mobile-evidence/request-1/screen-evidence|png",
    );

    const access = await provider.getTemporaryAccessUrl(stored.storageKey);
    const url = new URL(access.url);
    expect(url.protocol).toBe("https:");
    expect(url.searchParams.get("type")).toBe("authenticated");
    expect(Number(url.searchParams.get("expires_at"))).toBe(
      Math.floor(access.expiresAt.getTime() / 1000),
    );
    expect(access.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(access.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 10 * 60 * 1000);
  });

  it("rejects malformed stored evidence references", async () => {
    const provider = new CloudinarySellMobileEvidenceStorageProvider("test-cloud", "test-key", "test-secret");

    await expect(provider.getTemporaryAccessUrl("malformed-reference"))
      .rejects.toThrow("Invalid Cloudinary evidence storage key.");
  });
});
