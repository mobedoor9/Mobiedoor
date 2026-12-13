import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";

export type PhoneVerificationRequest = {
  phoneNumber: string;
  code: string;
};

export interface SellMobileSmsProvider {
  readonly name: string;
  sendVerification(input: PhoneVerificationRequest & { signal?: AbortSignal }): Promise<void>;
}

export interface SellMobilePaymentProvider {
  readonly name: string;
  verifyPayment(input: { reference: string; amountInPaise: number }): Promise<boolean>;
}

export interface SellMobileMarketDataProvider {
  readonly name: string;
  fetchObservations(input: { variantId: string; cityId: string }): Promise<Array<{
    kind: "LISTING" | "COMPLETED_SALE" | "MOBIEDOOR_PURCHASE" | "MOBIEDOOR_SALE";
    sourceName: string;
    sourceUrl?: string;
    observedAt: Date;
    priceInPaise: number;
    confidence: number;
    transactionReference?: string;
  }>>;
}

export interface SellMobileEvidenceStorageProvider {
  readonly name: string;
  upload(input: {
    requestId: string;
    kind: string;
    fileName: string;
    contentType: string;
    bytes: Buffer;
  }): Promise<{ storageKey: string }>;
  getTemporaryAccessUrl(storageKey: string): Promise<{ url: string; expiresAt: Date }>;
}

export class CloudinarySellMobileEvidenceStorageProvider implements SellMobileEvidenceStorageProvider {
  readonly name = "cloudinary-private";

  constructor(cloudName: string, apiKey: string, apiSecret: string) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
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
    const extension = input.contentType === "image/png" ? "png"
      : input.contentType === "image/webp" ? "webp" : "jpg";
    const response = await new Promise<{ public_id?: unknown; format?: unknown }>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream({
        resource_type: "image",
        type: "authenticated",
        access_mode: "authenticated",
        folder: "mobiedoor/sell-mobile-evidence",
        public_id: `${input.requestId}/${input.kind.toLowerCase()}-${randomUUID()}`,
        overwrite: false,
        invalidate: true,
      }, (error, result) => {
        if (error) reject(error);
        else resolve(result ?? {});
      });
      stream.end(input.bytes);
    });
    if (typeof response.public_id !== "string") {
      throw new Error("Cloudinary did not return a private evidence public ID.");
    }
    const format = typeof response.format === "string" ? response.format : extension;
    return { storageKey: `${response.public_id}|${format}` };
  }

  async getTemporaryAccessUrl(storageKey: string): Promise<{ url: string; expiresAt: Date }> {
    const separator = storageKey.lastIndexOf("|");
    if (separator < 1) throw new Error("Invalid Cloudinary evidence storage key.");
    const publicId = storageKey.slice(0, separator);
    const format = storageKey.slice(separator + 1);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const url = cloudinary.utils.private_download_url(publicId, format, {
      resource_type: "image",
      type: "authenticated",
      expires_at: Math.floor(expiresAt.getTime() / 1000),
      attachment: false,
    });
    return { url, expiresAt };
  }
}

let smsProvider: SellMobileSmsProvider | undefined;
let paymentProvider: SellMobilePaymentProvider | undefined;
let marketDataProvider: SellMobileMarketDataProvider | undefined;
let evidenceStorageProvider: SellMobileEvidenceStorageProvider | undefined;

/**
 * Application bootstrap may install an actual provider. The default is deliberately
 * unavailable: the API never treats a locally generated code as a delivered OTP.
 */
export function configureSellMobileSmsProvider(provider: SellMobileSmsProvider | undefined) {
  smsProvider = provider;
}

export function getSellMobileSmsProvider() {
  return smsProvider;
}

/** Payment confirmation is separate from the admin-recorded payment route. */
export function configureSellMobilePaymentProvider(provider: SellMobilePaymentProvider | undefined) {
  paymentProvider = provider;
}

export function getSellMobilePaymentProvider() {
  return paymentProvider;
}

export function configureSellMobileMarketDataProvider(provider: SellMobileMarketDataProvider | undefined) {
  marketDataProvider = provider;
}

export function getSellMobileMarketDataProvider() {
  return marketDataProvider;
}

export function configureSellMobileEvidenceStorageProvider(provider: SellMobileEvidenceStorageProvider | undefined) {
  evidenceStorageProvider = provider;
}

export function getSellMobileEvidenceStorageProvider() {
  return evidenceStorageProvider;
}
