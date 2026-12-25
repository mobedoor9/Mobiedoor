import { config } from "./config.js";

const OWNER_EMAIL = "mobiedoor3@gmail.com";
const RESEND_EMAILS_URL = "https://api.resend.com/emails";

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

export type ResendProviderError = {
  code?: string;
  name?: string;
  message?: string;
};

export class ResendApiError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly providerError?: ResendProviderError,
  ) {
    super(`Repair notification provider returned HTTP ${httpStatus}.`);
    this.name = "ResendApiError";
  }
}

type OwnerNotifierOptions = {
  apiKey?: string;
  from?: string;
  fetcher?: typeof fetch;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/gu, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

export function createOwnerRepairBookingNotifier(options: OwnerNotifierOptions) {
  return async (booking: OwnerRepairBookingNotification): Promise<string> => {
    if (!options.apiKey || !options.from) {
      throw new Error("Repair owner notification is not configured.");
    }

    const fetcher = options.fetcher ?? fetch;
    const details = [
      ["Booking reference", booking.bookingReference],
      ["Customer", booking.customerName],
      ["Phone", booking.phoneNumber],
      ["Device", `${booking.deviceBrand} ${booking.deviceModel}`],
      ["Repair issue", booking.repairIssue],
      ["Issue description", booking.issueDescription ?? "Not provided"],
      ["Appointment date", booking.preferredAppointmentDate.toISOString().slice(0, 10)],
      ["Appointment time", booking.preferredAppointmentTime],
      ["Address", booking.customerAddress],
    ] as const;

    const text = details.map(([label, value]) => `${label}: ${value}`).join("\n");
    const html = `<h2>New Mobedoor Repair Booking</h2><table>${details
      .map(([label, value]) =>
        `<tr><th align="left">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`,
      )
      .join("")}</table>`;

    const response = await fetcher(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `repair-booking/${booking.id}`,
      },
      body: JSON.stringify({
        from: options.from,
        to: [OWNER_EMAIL],
        subject: `New Mobedoor Repair Booking - ${booking.bookingReference}`,
        text,
        html,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const payload = await response.json().catch(() => ({})) as {
      id?: string;
      message?: string;
      name?: string;
      code?: string;
    };

    if (!response.ok) {
      throw new ResendApiError(response.status, {
        code: payload.code,
        name: payload.name,
        message: payload.message,
      });
    }

    if (!payload.id) {
      throw new Error("Repair notification provider returned no email ID.");
    }

    return payload.id;
  };
}

export const sendOwnerRepairBookingNotification =
  createOwnerRepairBookingNotifier({
    apiKey: config.resendApiKey,
    from: config.inquiryNotificationFrom,
  });
