import { config } from "./config.js";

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

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

export async function sendOwnerRepairBookingNotification(booking: OwnerRepairBookingNotification) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return "not-configured";
  const from = process.env.OWNER_NOTIFICATION_FROM?.trim() || "Mobedoor <notifications@mobiedoor.com>";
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
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [process.env.OWNER_NOTIFICATION_EMAIL?.trim() || "mobiedoor3@gmail.com"],
      subject: `New repair booking ${booking.bookingReference}`,
      text,
      html,
    }),
  });
  if (!response.ok) throw new Error(`Owner repair notification provider returned HTTP ${response.status}`);
  const body = await response.json().catch(() => ({})) as { id?: unknown };
  return typeof body.id === "string" ? body.id : "accepted";
}
