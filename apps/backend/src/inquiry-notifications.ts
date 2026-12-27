import { config } from "./config.js";

const OWNER_EMAIL = "mobiedoor3@gmail.com";
const RESEND_EMAILS_URL = "https://api.resend.com/emails";

export type InquiryCategory = "General contact" | "Trade-in" | "Partnership";

export type OwnerInquiryNotification = {
  id: string;
  category: InquiryCategory;
  customerName: string;
  phoneNumber: string;
  email?: string;
  description: string;
  submittedAt: Date;
  adminDashboardUrl: string;
};

export type OwnerRepairBookingNotification = {
  id: string;
  bookingReference: string;
  customerName: string;
  phoneNumber: string;
  deviceBrand: string;
  deviceModel: string;
  repairIssue: string;
  issueDescription?: string | null;
  preferredAppointmentDate: Date;
  preferredAppointmentTime: string;
  customerAddress: string;
};

type OwnerNotifierOptions = {
  apiKey?: string;
  from?: string;
  fetcher?: typeof fetch;
};

type SensitiveNotificationData = {
  customerName: string;
  phoneNumber: string;
  email?: string;
  privateValues: string[];
};

type OwnerEmailContent = {
  idempotencyKey: string;
  subject: string;
  text: string;
  html: string;
};

type ResendErrorDetails = {
  code?: string;
  name?: string;
  message: string;
};

const SAFE_ERROR_MESSAGE_FALLBACK = "Provider error message unavailable or omitted for privacy.";
const MAX_ERROR_TEXT_LENGTH = 256;

export class ResendApiError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly providerError: ResendErrorDetails,
    notificationKind: "inquiry" | "repair booking" = "inquiry",
  ) {
    super(`Resend rejected the owner ${notificationKind} notification with HTTP ${httpStatus}.`);
    this.name = "ResendApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizedText(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function inquirySensitiveData(inquiry: OwnerInquiryNotification): SensitiveNotificationData {
  return {
    customerName: inquiry.customerName,
    phoneNumber: inquiry.phoneNumber,
    email: inquiry.email,
    privateValues: [inquiry.description],
  };
}

function repairBookingSensitiveData(booking: OwnerRepairBookingNotification): SensitiveNotificationData {
  return {
    customerName: booking.customerName,
    phoneNumber: booking.phoneNumber,
    privateValues: [
      booking.bookingReference,
      booking.deviceBrand,
      booking.deviceModel,
      booking.repairIssue,
      booking.issueDescription ?? "",
      booking.preferredAppointmentDate.toISOString().slice(0, 10),
      booking.preferredAppointmentTime,
      booking.customerAddress,
    ],
  };
}

function containsSensitiveRequestData(value: string, privateData: SensitiveNotificationData, apiKey: string) {
  const normalizedValue = normalizedText(value);
  const valueWords: string[] = value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const privateValues = [privateData.customerName, privateData.email ?? "", ...privateData.privateValues, apiKey];
  if (privateValues.some(privateValue => {
    const normalizedPrivateValue = normalizedText(privateValue);
    return normalizedPrivateValue.length > 0 && normalizedValue.includes(normalizedPrivateValue);
  })) return true;

  const nameParts: string[] = privateData.customerName.match(/[\p{L}\p{N}]+/gu) ?? [];
  const emailParts: string[] = (privateData.email ?? "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const descriptionParts = privateData.privateValues.join(" ").match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const privateParts = [...nameParts, ...emailParts, ...descriptionParts].map(normalizedText);
  if (privateParts.some(part => valueWords.includes(part))) return true;

  const phoneDigits = privateData.phoneNumber.normalize("NFKC").replace(/\D/g, "");
  const valueDigits = value.normalize("NFKC").replace(/\D/g, "");
  const phoneParts = Array.from({ length: Math.max(phoneDigits.length - 3, 0) }, (_, index) =>
    phoneDigits.slice(index, index + 4));
  return (phoneDigits.length >= 5 && valueDigits.includes(phoneDigits))
    || phoneParts.some(part => valueDigits.includes(part));
}

function safeErrorIdentifier(value: unknown, privateData: SensitiveNotificationData, apiKey: string): string | undefined {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(candidate) || containsSensitiveRequestData(candidate, privateData, apiKey)) {
    return undefined;
  }
  return candidate;
}

function safeErrorMessage(value: unknown, privateData: SensitiveNotificationData, apiKey: string): string {
  if (typeof value !== "string" || containsSensitiveRequestData(value, privateData, apiKey)) {
    return SAFE_ERROR_MESSAGE_FALLBACK;
  }

  const message = value
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted]")
    .replace(/\b(?:\+?\d[\d\s().-]{5,}\d)\b/g, "[redacted]")
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, "[redacted]")
    .replace(/\b(?:re|sk)_[A-Za-z0-9_-]{8,}\b/gi, "[redacted]")
    .replace(/\b(api[_ -]?key|authorization|secret|token)\b["']?\s*[:=]\s*["']?[^"',\s}]+["']?/gi, "$1=[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ERROR_TEXT_LENGTH);
  return message || SAFE_ERROR_MESSAGE_FALLBACK;
}

function extractResendErrorDetails(
  responseBody: string,
  privateData: SensitiveNotificationData,
  apiKey: string,
): ResendErrorDetails {
  let payload: unknown;
  try {
    if (responseBody.trim()) payload = JSON.parse(responseBody);
  } catch {
    return { message: SAFE_ERROR_MESSAGE_FALLBACK };
  }

  const root = isRecord(payload) ? payload : undefined;
  const providerError = root && isRecord(root.error) ? root.error : root;
  return {
    code: safeErrorIdentifier(providerError?.code ?? root?.code, privateData, apiKey),
    name: safeErrorIdentifier(providerError?.name ?? root?.name, privateData, apiKey),
    message: safeErrorMessage(providerError?.message ?? root?.message, privateData, apiKey),
  };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function formatEmailBody(fields: Array<[string, string]>) {
  const text = fields.map(([label, value]) => `${label}:\n${value}`).join("\n\n");
  const html = fields
    .map(([label, value]) => `<p><strong>${escapeHtml(label)}:</strong><br>${escapeHtml(value).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return { text, html };
}

function formatInquiryEmailBody(inquiry: OwnerInquiryNotification) {
  return formatEmailBody([
    ["Customer name", inquiry.customerName],
    ["Phone number", inquiry.phoneNumber],
    ["Email address", inquiry.email || "Not provided"],
    ["Inquiry category", inquiry.category],
    ["Complete customer description", inquiry.description],
    ["Submission date and time", inquiry.submittedAt.toISOString()],
    ["Admin dashboard", inquiry.adminDashboardUrl],
  ]);
}

function formatRepairBookingEmailBody(booking: OwnerRepairBookingNotification) {
  return formatEmailBody([
    ["Booking reference", booking.bookingReference],
    ["Customer name", booking.customerName],
    ["Customer mobile", booking.phoneNumber],
    ["Device", `${booking.deviceBrand} ${booking.deviceModel}`],
    ["Repair issue", booking.repairIssue],
    ...(booking.issueDescription ? [["Additional issue details", booking.issueDescription] as [string, string]] : []),
    ["Preferred appointment", `${booking.preferredAppointmentDate.toISOString().slice(0, 10)} ${booking.preferredAppointmentTime}`],
    ["Service address", booking.customerAddress],
  ]);
}

async function sendOwnerEmail(
  options: OwnerNotifierOptions,
  content: OwnerEmailContent,
  privateData: SensitiveNotificationData,
  notificationKind: "inquiry" | "repair booking",
) {
  if (!options.apiKey || !options.from) {
    throw new Error("RESEND_API_KEY and INQUIRY_NOTIFICATION_FROM must be configured to send owner notifications.");
  }

  const fetcher = options.fetcher ?? globalThis.fetch;
  const response = await fetcher(RESEND_EMAILS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": content.idempotencyKey,
    },
    body: JSON.stringify({
      from: options.from,
      to: [OWNER_EMAIL],
      subject: content.subject,
      text: content.text,
      html: content.html,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    let responseBody = "";
    try {
      responseBody = await response.text();
    } catch {
      responseBody = "";
    }
    throw new ResendApiError(
      response.status,
      extractResendErrorDetails(responseBody, privateData, options.apiKey),
      notificationKind,
    );
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error(`Resend returned an invalid response for the owner ${notificationKind} notification.`);
  }

  if (!result || typeof result !== "object" || !("id" in result) || typeof result.id !== "string" || !result.id) {
    throw new Error(`Resend did not confirm an email ID for the owner ${notificationKind} notification.`);
  }
  return result.id;
}

export function createOwnerInquiryNotifier(options: OwnerNotifierOptions) {
  return async (inquiry: OwnerInquiryNotification): Promise<string> => {
    const { text, html } = formatInquiryEmailBody(inquiry);
    return sendOwnerEmail(options, {
      idempotencyKey: `customer-inquiry/${inquiry.id}`,
      subject: `New Mobedoor Customer Inquiry — ${inquiry.category}`,
      text,
      html,
    }, inquirySensitiveData(inquiry), "inquiry");
  };
}

export function createOwnerRepairBookingNotifier(options: OwnerNotifierOptions) {
  return async (booking: OwnerRepairBookingNotification): Promise<string> => {
    const { text, html } = formatRepairBookingEmailBody(booking);
    return sendOwnerEmail(options, {
      idempotencyKey: `repair-booking/${booking.id}`,
      subject: `New Mobedoor Repair Booking — ${booking.bookingReference}`,
      text,
      html,
    }, repairBookingSensitiveData(booking), "repair booking");
  };
}

export const sendOwnerInquiryNotification = createOwnerInquiryNotifier({
  apiKey: config.resendApiKey,
  from: config.inquiryNotificationFrom,
});

export const sendOwnerRepairBookingNotification = createOwnerRepairBookingNotifier({
  apiKey: config.resendApiKey,
  from: config.inquiryNotificationFrom,
});
