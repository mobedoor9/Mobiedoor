import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  uploadStream: vi.fn(),
  privateDownloadUrl: vi.fn(),
}));

vi.mock("cloudinary", () => ({
  v2: {
    config: mocks.config,
    uploader: { upload_stream: mocks.uploadStream },
    utils: { private_download_url: mocks.privateDownloadUrl },
  },
}));

import { CloudinarySellMobileEvidenceStorageProvider } from "./cloudinary-evidence-storage.js";

describe("CloudinarySellMobileEvidenceStorageProvider", () => {
  const credentials = {
    cloudName: "test-cloud",
    apiKey: "test-key",
    apiSecret: "test-secret",
  };

  let provider: CloudinarySellMobileEvidenceStorageProvider;

  beforeEach(() => {
    vi.clearAllMocks();

    mocks.privateDownloadUrl.mockReturnValue(
      "https://res.cloudinary.com/test-cloud/image/authenticated/test.jpg",
    );

    mocks.uploadStream.mockImplementation((
      options: Record<string, unknown>,
      callback: (error: Error | null, result?: { public_id: string; format: string }) => void,
    ) => {
      const stream = new PassThrough();

      stream.on("finish", () => {
        callback(null, {
          public_id: `${options.folder}/${options.public_id}`,
          format: String(options.format),
        });
      });

      return stream;
    });

    provider = new CloudinarySellMobileEvidenceStorageProvider(credentials);
  });

  it("configures Cloudinary with secure credentials", () => {
    expect(mocks.config).toHaveBeenCalledWith({
      cloud_name: credentials.cloudName,
      api_key: credentials.apiKey,
      api_secret: credentials.apiSecret,
      secure: true,
    });
  });

  it("uploads evidence as an authenticated image", async () => {
    const result = await provider.upload({
      requestId: "request-1",
      kind: "front",
      fileName: "front.jpg",
      contentType: "image/jpeg",
      bytes: Buffer.from("test-image"),
    });

    expect(mocks.uploadStream).toHaveBeenCalledOnce();

    const options = mocks.uploadStream.mock.calls[0]![0];

    expect(options.type).toBe("authenticated");
    expect(options.resource_type).toBe("image");
    expect(options.folder).toBe("mobiedoor/sell-mobile/evidence");

    const stored = JSON.parse(result.storageKey);

    expect(stored.publicId).toMatch(
      /^mobiedoor\/sell-mobile\/evidence\//,
    );
    expect(stored.format).toBe("jpg");
    expect(result.storageKey).not.toContain("https://");
  });

  it("uses a configured Preview folder and validates its storage keys", async () => {
    const previewFolder = "mobiedoor/sell-mobile/evidence-preview";
    const previewProvider = new CloudinarySellMobileEvidenceStorageProvider({
      ...credentials,
      evidenceFolder: previewFolder,
    });

    const result = await previewProvider.upload({
      requestId: "request-1",
      kind: "front",
      fileName: "front.jpg",
      contentType: "image/jpeg",
      bytes: Buffer.from("test-image"),
    });

    const options = mocks.uploadStream.mock.calls[0]![0];
    const stored = JSON.parse(result.storageKey);

    expect(options.folder).toBe(previewFolder);
    expect(stored.publicId).toMatch(
      /^mobiedoor\/sell-mobile\/evidence-preview\//,
    );

    await previewProvider.getTemporaryAccessUrl(result.storageKey);

    expect(mocks.privateDownloadUrl).toHaveBeenCalledWith(
      stored.publicId,
      "jpg",
      expect.any(Object),
    );
  });

  it("rejects invalid evidence folders", () => {
    expect(
      () => new CloudinarySellMobileEvidenceStorageProvider({
        ...credentials,
        evidenceFolder: "../outside",
      }),
    ).toThrow("Invalid Cloudinary evidence folder.");
  });

  it("rejects unsupported image types", async () => {
    await expect(provider.upload({
      requestId: "request-1",
      kind: "front",
      fileName: "front.gif",
      contentType: "image/gif",
      bytes: Buffer.from("test"),
    })).rejects.toThrow("Unsupported");

    expect(mocks.uploadStream).not.toHaveBeenCalled();
  });

  it("rejects empty image data", async () => {
    await expect(provider.upload({
      requestId: "request-1",
      kind: "front",
      fileName: "front.jpg",
      contentType: "image/jpeg",
      bytes: Buffer.alloc(0),
    })).rejects.toThrow("empty");
  });

  it("generates a temporary authenticated download URL", async () => {
    const storageKey = JSON.stringify({
      publicId: "mobiedoor/sell-mobile/evidence/test-id",
      format: "jpg",
    });

    const result = await provider.getTemporaryAccessUrl(storageKey);

    expect(mocks.privateDownloadUrl).toHaveBeenCalledWith(
      "mobiedoor/sell-mobile/evidence/test-id",
      "jpg",
      expect.objectContaining({
        resource_type: "image",
        type: "authenticated",
        expires_at: expect.any(Number),
      }),
    );

    expect(result.url.startsWith("https://")).toBe(true);
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(result.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000 + 1000);
  });

  it("rejects invalid storage keys", async () => {
    await expect(
      provider.getTemporaryAccessUrl("not-json"),
    ).rejects.toThrow("Invalid Cloudinary");

    await expect(
      provider.getTemporaryAccessUrl(JSON.stringify({
        publicId: "outside/evidence/test",
        format: "jpg",
      })),
    ).rejects.toThrow("Invalid Cloudinary");
  });
});
