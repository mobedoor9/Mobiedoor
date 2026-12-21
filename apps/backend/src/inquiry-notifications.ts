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

type OwnerInquiryNotifierOptions = {
  apiKey?: string;
  from?: string;
  fetcher?: typeof fetch;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function formatEmailBody(inquiry: OwnerInquiryNotification) {
  const fields: Array<[string, string]> = [
    ["Customer name", inquiry.customerName],
    ["Phone number", inquiry.phoneNumber],
    ["Email address", inquiry.email || "Not provided"],
    ["Inquiry category", inquiry.category],
    ["Complete customer description", inquiry.description],
    ["Submission date and time", inquiry.submittedAt.toISOString()],
    ["Admin dashboard", inquiry.adminDashboardUrl],
  ];
  const text = fields.map(([label, value]) => `${label}:\n${value}`).join("\n\n");
  const html = fields
    .map(([label, value]) => `<p><strong>${escapeHtml(label)}:</strong><br>${escapeHtml(value).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return { text, html };
}

export function createOwnerInquiryNotifier(options: OwnerInquiryNotifierOptions) {
  const fetcher = options.fetcher ?? globalThis.fetch;
  return async (inquiry: OwnerInquiryNotification): Promise<string> => {
    if (!options.apiKey || !options.from) {
      throw new Error("RESEND_API_KEY and INQUIRY_NOTIFICATION_FROM must be configured to send owner inquiry notifications.");
    }

    const { text, html } = formatEmailBody(inquiry);
    const response = await fetcher(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `customer-inquiry/${inquiry.id}`,
      },
      body: JSON.stringify({
        from: options.from,
        to: [OWNER_EMAIL],
        subject: `New Mobedoor Customer Inquiry — ${inquiry.category}`,
        text,
        html,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`Resend rejected the owner inquiry notification with HTTP ${response.status}.`);
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new Error("Resend returned an invalid response for the owner inquiry notification.");
    }

    if (!result || typeof result !== "object" || !("id" in result) || typeof result.id !== "string" || !result.id) {
      throw new Error("Resend did not confirm an email ID for the owner inquiry notification.");
    }
    return result.id;
  };
}

export const sendOwnerInquiryNotification = createOwnerInquiryNotifier({
  apiKey: config.resendApiKey,
  from: config.inquiryNotificationFrom,
});
