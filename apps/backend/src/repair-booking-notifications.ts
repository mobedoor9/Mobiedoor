import { config } from "./config.js";
import { NOTIFICATION_REQUEST_TIMEOUT_MS } from "./notification-config.js";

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

type OwnerRepairBookingNotifierOptions = {
  apiKey?: string;
  from?: string;
  to?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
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

export function createOwnerRepairBookingNotifier(options: OwnerRepairBookingNotifierOptions) {
  const fetcher = options.fetcher ?? globalThis.fetch;
  return async (booking: OwnerRepairBookingNotification) => {
    if (!options.apiKey || !options.from || !options.to) return "not-configured";

    const fields = [
      ["Booking reference", booking.bookingReference],
      ["Customer name", booking.customerName],
      ["Customer mobile", booking.phoneNumber],
      ["Device", `${booking.deviceBrand} ${booking.deviceModel}`],
      ["Repair issue", booking.repairIssue],
      ["Additional issue details", booking.issueDescription ?? "None"],
      ["Preferred appointment", `${booking.preferredAppointmentDate.toISOString().slice(0, 10)} ${booking.preferredAppointmentTime}`],
      ["Service address", booking.customerAddress],
    ];
    const text = fields.map(([label, value]) => `${label}: ${value}`).join("\n");
    const html = fields.map(([label, value]) => `<p><strong>${escapeHtml(label)}:</strong><br>${escapeHtml(value)}</p>`).join("");
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: options.from,
        to: [options.to],
        subject: `New repair booking ${booking.bookingReference}`,
        text,
        html,
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? NOTIFICATION_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Owner repair notification provider returned HTTP ${response.status}`);
    const body: unknown = await response.json();
    if (
      typeof body !== "object" ||
      body === null ||
      !("id" in body) ||
      typeof body.id !== "string" ||
      !body.id.trim()
    ) throw new Error("Owner repair notification provider returned an invalid response");
    return body.id;
  };
}

export const sendOwnerRepairBookingNotification = createOwnerRepairBookingNotifier({
  apiKey: config.resendApiKey,
  from: config.inquiryNotificationFrom,
  to: config.repairBookingNotificationEmail,
});
