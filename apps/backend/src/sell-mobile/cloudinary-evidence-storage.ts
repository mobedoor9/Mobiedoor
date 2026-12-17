import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import type { SellMobileEvidenceStorageProvider } from "./provider-adapters.js";

const EVIDENCE_FOLDER = "mobiedoor/sell-mobile/evidence";
const URL_LIFETIME_MS = 5 * 60 * 1000;

const FORMAT_BY_CONTENT_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const ALLOWED_FORMATS = new Set(["jpg", "png", "webp"]);

interface StoredEvidenceKey {
  publicId: string;
  format: string;
}

export class CloudinarySellMobileEvidenceStorageProvider
  implements SellMobileEvidenceStorageProvider
{
  readonly name = "cloudinary";
  private readonly evidenceFolder: string;

  constructor(credentials: {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
    evidenceFolder?: string;
  }) {
    if (
      !credentials.cloudName.trim() ||
      !credentials.apiKey.trim() ||
      !credentials.apiSecret.trim()
    ) {
      throw new Error("Cloudinary evidence storage credentials are incomplete.");
    }

    const evidenceFolder = credentials.evidenceFolder ?? EVIDENCE_FOLDER;

    if (
      typeof evidenceFolder !== "string" ||
      evidenceFolder.split("/").some(
        (segment) =>
          !segment ||
          /^[A-Za-z0-9_-]+$/.exec(segment)?.[0] !== segment,
      )
    ) {
      throw new Error("Invalid Cloudinary evidence folder.");
    }

    this.evidenceFolder = evidenceFolder;

    cloudinary.config({
      cloud_name: credentials.cloudName,
      api_key: credentials.apiKey,
      api_secret: credentials.apiSecret,
      secure: true,
    });
  }

  async upload(input: {
    requestId: string;
    kind: string;
    fileName: string;
    contentType: string;
    bytes: Buffer;
  }): Promise<{ storageKey: string }> {
    const format = FORMAT_BY_CONTENT_TYPE[input.contentType];

    if (!format) {
      throw new Error("Unsupported inspection evidence image type.");
    }

    if (!input.bytes.length) {
      throw new Error("Inspection evidence image is empty.");
    }

    const publicId = `${this.evidenceFolder}/${randomUUID()}`;

    const result = await new Promise<{ public_id: string; format: string }>(
      (resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: this.evidenceFolder,
            public_id: publicId.split("/").pop(),
            resource_type: "image",
            type: "authenticated",
            overwrite: false,
            unique_filename: false,
            format,
          },
          (error, response) => {
            if (error || !response) {
              reject(error ?? new Error("Cloudinary returned no upload result."));
              return;
            }

            resolve({
              public_id: response.public_id,
              format: response.format,
            });
          },
        );

        stream.end(input.bytes);
      },
    );

    if (
      result.public_id !== publicId ||
      !ALLOWED_FORMATS.has(result.format)
    ) {
      throw new Error("Cloudinary returned unexpected evidence metadata.");
    }

    const storageKey: StoredEvidenceKey = {
      publicId: result.public_id,
      format: result.format,
    };

    return { storageKey: JSON.stringify(storageKey) };
  }

  async getTemporaryAccessUrl(
    storageKey: string,
  ): Promise<{ url: string; expiresAt: Date }> {
    let stored: StoredEvidenceKey;

    try {
      stored = JSON.parse(storageKey) as StoredEvidenceKey;
    } catch {
      throw new Error("Invalid Cloudinary evidence storage key.");
    }

    if (
      typeof stored.publicId !== "string" ||
      !stored.publicId.startsWith(`${this.evidenceFolder}/`) ||
      typeof stored.format !== "string" ||
      !ALLOWED_FORMATS.has(stored.format)
    ) {
      throw new Error("Invalid Cloudinary evidence storage metadata.");
    }

    const expiresAt = new Date(Date.now() + URL_LIFETIME_MS);

    const url = cloudinary.utils.private_download_url(
      stored.publicId,
      stored.format,
      {
        resource_type: "image",
        type: "authenticated",
        expires_at: Math.floor(expiresAt.getTime() / 1000),
      },
    );

    if (new URL(url).protocol !== "https:") {
      throw new Error("Cloudinary returned a non-HTTPS evidence URL.");
    }

    return { url, expiresAt };
  }
}
